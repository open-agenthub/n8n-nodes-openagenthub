import assert from "node:assert/strict";
import { mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { startRuntime, root, runtime } from "./runtime.mjs";
import { token } from "./fixture.mjs";
const { chromium, expect, selectors } = await import(
  pathToFileURL(resolve(runtime, "node_modules/@playwright/test/index.mjs"))
);
selectors.setTestIdAttribute("data-test-id");
const instance = await startRuntime();
const runtimeVersion = JSON.parse(
  await readFile(resolve(runtime, "node_modules/n8n/package.json"), "utf8"),
).version;
const installation = process.env.N8N_E2E_UPGRADE_FROM ? "upgrade" : "fresh";
const artifacts = resolve(
  root,
  "artifacts/e2e",
  runtimeVersion + "-" + installation,
);
await rm(artifacts, { recursive: true, force: true });
await mkdir(artifacts, { recursive: true });
const results = [];
let browser, context, page;
let goodWorkflowId;
const check = async (name, fn) => {
  await fn();
  results.push(name);
  console.log("PASS", name);
};
try {
  console.log("Connecting Chromium");
  browser = process.env.N8N_E2E_CDP
    ? await chromium.connectOverCDP(process.env.N8N_E2E_CDP, { timeout: 15000 })
    : await chromium.launch({ headless: true });
  context = process.env.N8N_E2E_CDP
    ? browser.contexts()[0]
    : await browser.newContext();
  console.log("Opening test page");
  page = process.env.N8N_E2E_CDP ? context.pages()[0] : await context.newPage();
  const origin =
    process.env.N8N_E2E_BROWSER_URL || `http://127.0.0.1:${instance.port}`;
  const api = async (
    path,
    body,
    method = body === undefined ? "GET" : "POST",
  ) => {
    const response = await context.request.fetch(origin + path, {
      method,
      data: body,
    });
    const value = await response.json();
    assert.ok(response.ok(), `${method} ${path}: HTTP ${response.status()}`);
    return value.data ?? value;
  };
  console.log("Setting up isolated owner");
  await api("/rest/owner/setup", {
    email: "e2e@example.invalid",
    firstName: "Browser",
    lastName: "Test",
    password: "DisposableE2e123!",
  });
  const saved = await api("/rest/credentials", {
    name: "Synthetic AgentHub fixture",
    type: "openAgentHubApi",
    data: { baseUrl: instance.fixture.url, token, allowLocalHttp: true },
  });
  const credentials = { openAgentHubApi: { id: saved.id, name: saved.name } };
  await check(
    "real n8n credential test: success and denied authentication",
    async () => {
      const result = await api("/rest/credentials/test", {
        credentials: {
          id: saved.id,
          name: saved.name,
          type: "openAgentHubApi",
          data: { baseUrl: instance.fixture.url, token, allowLocalHttp: true },
        },
      });
      assert.equal(result.status, "OK", result.message);
      instance.fixture.state.credentialStatus = 401;
      const failed = await api("/rest/credentials/test", {
        credentials: {
          id: saved.id,
          name: saved.name,
          type: "openAgentHubApi",
          data: { baseUrl: instance.fixture.url, token, allowLocalHttp: true },
        },
      });
      assert.equal(failed.status, "Error");
      assert.ok(!JSON.stringify(failed).includes(token));
      instance.fixture.state.credentialStatus = 200;
    },
  );
  const start = {
    id: "start",
    name: "Start",
    type: "n8n-nodes-base.manualTrigger",
    typeVersion: 1,
    position: [0, 0],
    parameters: {},
  };
  const node = (name, parameters, version = 3) => ({
    id: name,
    name,
    type: "n8n-nodes-openagenthub.openAgentHub",
    typeVersion: version,
    position: [260, 0],
    parameters,
    credentials,
  });
  const createParameters = {
    operation: "create",
    title: "Browser fixture session",
    agent: "Codex",
    mode: "Interactive",
    authMode: "Subscription",
    gitPatScope: "none",
  };
  const createWorkflow = async (name, nodes) => {
    const connections = {};
    for (let i = 0; i < nodes.length - 1; i++)
      connections[nodes[i].name] = {
        main: [[{ node: nodes[i + 1].name, type: "main", index: 0 }]],
      };
    return api("/rest/workflows", {
      name,
      nodes: nodes.map((node, index) => ({
        ...node,
        position: [260 * index, 0],
      })),
      connections,
      settings: { executionOrder: "v1" },
    });
  };
  const workflow = await createWorkflow("AgentHub browser E2E fixture", [
    start,
    node("OpenAgentHub", createParameters),
  ]);
  await page.goto(origin + "/workflow/" + workflow.id);
  const testId = (id) => page.getByTestId(id);
  await testId("canvas-node").filter({ hasText: "OpenAgentHub" }).dblclick();
  const select = async (field, label) => {
    const input = testId("parameter-input-" + field).locator(".el-select");
    const option = page.getByRole("option", { name: label, exact: true });
    // A dependent field can remount while its options load, closing an already
    // opened dropdown. Reopen it until the expected option is actually visible.
    // Missing/failed API options still fail this bounded assertion.
    await expect(async () => {
      if (!(await option.isVisible())) await input.click();
      await expect(option).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 12000, intervals: [200, 500, 1000] });
    await option.click();
    if (["repositoryProviders", "connectedRepos", "gitPatIds"].includes(field))
      await page.keyboard.press("Escape");
  };
  await check(
    "browser: harness and login catalogs use current editor selection",
    async () => {
      await select("agent", "Claude");
      await select("credentialId", "Fixture Claude");
      await select("agent", "Codex");
      await select("credentialId", "Fixture Codex");
    },
  );
  await check(
    "browser: Git PATs, connected OAuth provider, search and repository multiselect",
    async () => {
      await select("gitPatScope", "Selected Accounts");
      await select("gitPatIds", "GitHub — github.com");
      const repositoryResponse = (query) =>
        page.waitForResponse((response) => {
          if (!response.url().includes("/dynamic-node-parameters/options"))
            return false;
          const body = response.request().postDataJSON();
          return (
            body?.methodName === "getRepositories" &&
            body.currentNodeParameters.repositoryProviders?.includes(
              "github",
            ) &&
            (body.currentNodeParameters.repositorySearch || "") === query
          );
        });
      const connectedResponse = repositoryResponse("");
      await select("repositoryProviders", "Fixture GitHub — fixture");
      await (await connectedResponse).json();
      const search = testId("parameter-input-repositorySearch").locator(
        "input",
      );
      const filteredResponse = repositoryResponse("demo");
      await search.fill("demo");
      await search.blur();
      await (await filteredResponse).json();
      await testId("parameter-input-connectedRepos")
        .locator(".el-select")
        .click();
      await expect(
        page.getByRole("option", {
          name: "fixture/demo (github)",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("option", {
          name: "fixture/second (github)",
          exact: true,
        }),
      ).toHaveCount(0);
      await page.keyboard.press("Escape");
      const clearedResponse = repositoryResponse("");
      await search.fill("");
      await search.blur();
      await (await clearedResponse).json();
      await select("connectedRepos", "fixture/demo (github)");
      await select("connectedRepos", "fixture/second (github)");
      assert.ok(
        instance.fixture.calls.some(
          (c) =>
            c.path.endsWith("/git/projects") &&
            c.query.provider === "github" &&
            c.query.q === "demo",
        ),
      );
      await page.screenshot({
        path: resolve(artifacts, "git-multiselect.png"),
        fullPage: true,
      });
    },
  );
  await check("browser: project and MCP manual fields in v3", async () => {
    await testId("parameter-input-projectId")
      .locator("input")
      .fill("project-fixture");
    await testId("fixed-collection-manualMcpServers")
      .getByRole("button", { name: "Add MCP Server" })
      .click();
    await testId("fixed-collection-manualMcpServers")
      .locator("input")
      .fill("mcp-fixture");
  });
  const executeStep = async () => {
    const response = page.waitForResponse(
      (r) => r.url().endsWith("/run") && r.request().method() === "POST",
    );
    await testId("node-execute-button").click();
    const r = await response;
    assert.ok(r.ok());
    return (await r.json()).data.executionId;
  };
  const waitExecution = async (id, status = "success") => {
    await expect
      .poll(
        async () => {
          const v = await api("/rest/executions");
          return v.results.find((execution) => execution.id === id)?.status;
        },
        { timeout: 20000 },
      )
      .toBe(status);
  };
  await check(
    "browser execution: selected repositories and least-privilege payload",
    async () => {
      const id = await executeStep();
      await waitExecution(id);
      const call = instance.fixture.calls.find(
        (c) => c.method === "POST" && c.path === "/api/remote/sessions",
      );
      assert.ok(call);
      assert.equal(call.body.agent, "Codex");
      assert.equal(call.body.credentialId, "login-codex");
      assert.deepEqual(call.body.gitPatIds, ["pat-github"]);
      assert.equal(call.body.autoApprove, false);
      assert.equal(call.body.runAsRoot, false);
      assert.deepEqual(call.body.repos, [
        {
          url: "https://github.com/fixture/demo.git",
          branch: "main",
          providerId: "github",
        },
        {
          url: "https://github.com/fixture/second.git",
          branch: "develop",
          providerId: "github",
        },
      ]);
      assert.equal(call.body.projectId, "project-fixture");
      assert.deepEqual(call.body.mcpServerIds, ["mcp-fixture"]);
    },
  );
  const options = async (method, field, params = {}, version = 3) =>
    api("/rest/dynamic-node-parameters/options", {
      nodeTypeAndVersion: {
        name: "n8n-nodes-openagenthub.openAgentHub",
        version,
      },
      path: "parameters." + field,
      methodName: method,
      credentials,
      currentNodeParameters: { ...createParameters, ...params },
    });
  await check(
    "real n8n dynamic options: denied/missing Git routes explain recovery",
    async () => {
      for (const [status, hint] of [
        [403, "Restricted tokens"],
        [404, "Update AgentHub"],
      ]) {
        instance.fixture.state.gitStatus = status;
        const response = await context.request.post(
          origin + "/rest/dynamic-node-parameters/options",
          {
            data: {
              nodeTypeAndVersion: {
                name: "n8n-nodes-openagenthub.openAgentHub",
                version: 3,
              },
              path: "parameters.repositoryProviders",
              methodName: "getGitProviders",
              credentials,
              currentNodeParameters: createParameters,
            },
          },
        );
        const value = await response.text();
        assert.ok(value.includes(hint));
        assert.ok(!value.includes(token));
      }
      instance.fixture.state.gitStatus = 200;
    },
  );
  await check(
    "real n8n dynamic options: legacy version 2 personal-token Git remains compatible",
    async () => {
      const providers = await options(
        "getGitProviders",
        "repositoryProviders",
        { creationAuthentication: "personal" },
        2,
      );
      assert.equal(providers[0].value, "github");
      const repositories = await options(
        "getRepositories",
        "connectedRepos",
        {
          creationAuthentication: "personal",
          repositoryProviders: ["github"],
          repositorySearch: "second",
        },
        2,
      );
      assert.equal(repositories.length, 1);
    },
  );
  // Every offered v3 operation executes in the real n8n engine. The fixture accepts only exact routes/methods.
  const matrix = [
    ["create", createParameters, "POST", "/api/remote/sessions"],
    ["get", {}, "GET", ""],
    ["list", {}, "GET", "/api/remote/sessions"],
    ["update", { settings: '{"title":"Updated fixture"}' }, "PATCH", ""],
    [
      "switchCredential",
      { credentialId: "login-codex" },
      "PATCH",
      "/credential",
    ],
    ["sendMessage", { message: "Browser E2E message" }, "POST", "/messages"],
    ["transcript", { offset: 0, pageSize: 1000 }, "GET", "/transcript"],
    ["shares", {}, "GET", "/shares"],
    [
      "shareUser",
      { recipient: "reader@example.invalid", role: "viewer" },
      "POST",
      "/shares/users",
    ],
    ["shareLink", { role: "viewer", expiresAt: "" }, "POST", "/shares/links"],
    [
      "revokeUser",
      { recipient: "reader@example.invalid" },
      "DELETE",
      "/shares/users/reader%40example.invalid",
    ],
    [
      "revokeLink",
      { linkId: "fixture-link" },
      "DELETE",
      "/shares/links/fixture-link",
    ],
    ["stop", {}, "POST", "/pause"],
    ["resume", {}, "POST", "/resume"],
    ["delete", { confirmDelete: true }, "DELETE", ""],
  ];
  await check(
    "browser workflow: all 15 offered v3 operations reach exact API routes",
    async () => {
      const descriptions = await api("/rest/node-types", {
        nodeInfos: [
          { name: "n8n-nodes-openagenthub.openAgentHub", version: 3 },
        ],
      });
      const icon = descriptions[0].iconUrl;
      const iconPath = typeof icon === "string" ? icon : icon.light;
      const iconResponse = await context.request.get(
        new URL(iconPath, origin).toString(),
      );
      assert.ok(iconResponse.ok());
      assert.ok(
        (await iconResponse.body()).equals(
          await readFile(resolve(root, "nodes/OpenAgentHub/openagenthub.png")),
        ),
      );
      const offered = descriptions[0].properties
        .find((p) => p.name === "operation")
        .options.map((o) => o.value)
        .filter((value) => value !== "__CUSTOM_API_CALL__")
        .sort();
      assert.deepEqual(offered, matrix.map((m) => m[0]).sort());
      const nodes = [
        start,
        ...matrix.map(([op, extra], i) => ({
          ...node(op, {
            operation: op,
            sessionId: "fixture-session",
            ...extra,
          }),
          position: [260 * (i + 1), 0],
        })),
      ];
      const workflow = await createWorkflow(
        "AgentHub all operations E2E fixture",
        nodes,
      );
      await page.goto(origin + "/workflow/" + workflow.id);
      await expect(testId("execute-workflow-button")).toBeVisible();
      goodWorkflowId = workflow.id;
      const before = instance.fixture.calls.length;
      const response = page.waitForResponse(
        (r) => r.url().endsWith("/run") && r.request().method() === "POST",
      );
      await testId("execute-workflow-button").click();
      const id = (await (await response).json()).data.executionId;
      await waitExecution(id);
      const actual = instance.fixture.calls
        .slice(before)
        .filter((c) => c.path.startsWith("/api/remote/sessions"));
      assert.deepEqual(
        actual.map((c) => [c.method, c.path]),
        matrix.map(([, , method, path]) => [
          method,
          path.startsWith("/api/")
            ? path
            : "/api/remote/sessions/fixture-session" + path,
        ]),
      );
      assert.deepEqual(actual[3].body, { title: "Updated fixture" });
      assert.deepEqual(actual[4].body, { credentialId: "login-codex" });
      assert.deepEqual(actual[5].body, { body: "Browser E2E message" });
      assert.deepEqual(actual[6].query, { offset: "0", maxChars: "1000" });
      assert.deepEqual(actual[8].body, {
        recipient: "reader@example.invalid",
        role: "viewer",
      });
      await page.screenshot({
        path: resolve(artifacts, "all-operations.png"),
        fullPage: true,
      });
    },
  );
  await check(
    "real n8n engine: deletion opt-in blocks the outgoing request",
    async () => {
      const workflow = await createWorkflow(
        "AgentHub denied delete E2E fixture",
        [
          start,
          node("Delete", {
            operation: "delete",
            sessionId: "fixture-session",
            confirmDelete: false,
          }),
        ],
      );
      await page.goto(origin + "/workflow/" + workflow.id);
      const before = instance.fixture.calls.filter(
        (c) => c.method === "DELETE",
      ).length;
      const response = page.waitForResponse(
        (r) => r.url().endsWith("/run") && r.request().method() === "POST",
      );
      await testId("execute-workflow-button").click();
      const id = (await (await response).json()).data.executionId;
      await waitExecution(id, "error");
      assert.equal(
        instance.fixture.calls.filter((c) => c.method === "DELETE").length,
        before,
      );
    },
  );
  await check(
    "v4 browser: pasted MCP JSON, Auto Approve and manual repositories",
    async () => {
      const w = await createWorkflow("AgentHub v4 native form", [
        start,
        node(
          "Native v4",
          {
            ...createParameters,
            repositorySource: "manual",
            mcpSource: "inline",
          },
          4,
        ),
      ]);
      await page.goto(origin + "/workflow/" + w.id);
      await testId("canvas-node").filter({ hasText: "Native v4" }).dblclick();
      await expect(testId("parameter-input-repositoryProviders")).toHaveCount(
        0,
      );
      await expect(testId("fixed-collection-manualMcpServers")).toHaveCount(0);
      const approval = testId("parameter-input-autoApprove");
      await approval
        .locator('.el-switch, button[role="switch"], button[role="checkbox"]')
        .first()
        .click();
      const mcp = testId("parameter-input-mcpConfigJson");
      await mcp
        .locator('.cm-content[contenteditable="true"]')
        .fill(
          '{"mcpServers":{"docs":{"type":"http","url":"https://mcp.example/mcp"}}}',
        );
      await testId("parameter-input-title").locator("input").click();
      const before = instance.fixture.calls.length;
      await waitExecution(await executeStep());
      const call = instance.fixture.calls
        .slice(before)
        .find((c) => c.method === "POST" && c.path === "/api/remote/sessions");
      assert.equal(call.body.autoApprove, true);
      assert.deepEqual(JSON.parse(call.body.mcpConfigJson), {
        mcpServers: { docs: { type: "http", url: "https://mcp.example/mcp" } },
      });
      assert.deepEqual(call.body.mcpServerIds, []);
      await page.screenshot({
        path: resolve(artifacts, "v4-native-form.png"),
        fullPage: true,
      });
    },
  );
  await check(
    "v4 browser workflow: Git diagnosis, message pages and all delivery modes",
    async () => {
      const before = instance.fixture.calls.length;
      const w = await createWorkflow("AgentHub v4 messages", [
        start,
        node("Check Git", { operation: "gitAccess" }, 4),
        node(
          "Get Last",
          {
            operation: "messages",
            sessionId: "fixture-session",
            messageLimit: 1,
            messageCursor: "",
          },
          4,
        ),
        node(
          "Get Older",
          {
            operation: "messages",
            sessionId: "fixture-session",
            messageLimit: 1,
            messageCursor: '={{$node["Get Last"].json.nextCursor}}',
          },
          4,
        ),
        ...["queued", "immediate", "interrupt"].map((mode) =>
          node(
            mode,
            {
              operation: "sendMessage",
              sessionId: "fixture-session",
              message: "Fixture delivery",
              deliveryMode: mode,
            },
            4,
          ),
        ),
      ]);
      await page.goto(origin + "/workflow/" + w.id);
      const response = page.waitForResponse(
        (r) => r.url().endsWith("/run") && r.request().method() === "POST",
      );
      await testId("execute-workflow-button").click();
      await waitExecution((await (await response).json()).data.executionId);
      const calls = instance.fixture.calls.slice(before);
      const pages = calls.filter(
        (c) => c.method === "GET" && c.path.endsWith("/messages"),
      );
      assert.deepEqual(
        pages.map((c) => c.query),
        [{ limit: "1" }, { limit: "1", cursor: "older-page" }],
      );
      assert.deepEqual(
        calls
          .filter((c) => c.method === "POST" && c.path.endsWith("/messages"))
          .map((c) => c.body),
        [
          { body: "Fixture delivery", priority: false, interrupt: false },
          { body: "Fixture delivery", priority: true, interrupt: false },
          { body: "Fixture delivery", priority: true, interrupt: true },
        ],
      );
      await testId("canvas-node").filter({ hasText: "Get Last" }).dblclick();
      await expect(testId("output-panel")).toContainText("latest-message");
      await page.screenshot({
        path: resolve(artifacts, "v4-messages.png"),
        fullPage: true,
      });
    },
  );
  await check(
    "browser workflow: legacy node versions 1 and 2 still execute",
    async () => {
      for (const version of [1, 2]) {
        const params =
          version === 1
            ? {
                operation: "create",
                settings: '{"title":"Legacy fixture","agent":"Codex"}',
              }
            : { ...createParameters, creationAuthentication: "personal" };
        const workflow = await createWorkflow(
          `AgentHub v${version} compatibility`,
          [
            start,
            node("Legacy Create", params, version),
            node(
              "Legacy Get",
              { operation: "get", sessionId: "fixture-session" },
              version,
            ),
            node(
              "Legacy Delete",
              {
                operation: "delete",
                sessionId: "fixture-session",
                confirmDelete: true,
              },
              version,
            ),
          ],
        );
        await page.goto(origin + "/workflow/" + workflow.id);
        const response = page.waitForResponse(
          (r) => r.url().endsWith("/run") && r.request().method() === "POST",
        );
        await testId("execute-workflow-button").click();
        const id = (await (await response).json()).data.executionId;
        await waitExecution(id);
      }
    },
  );
  await check(
    "browser workflow: legacy JWT polling trigger emits a synthetic message",
    async () => {
      const saved = await api("/rest/credentials", {
        name: "Synthetic legacy JWT fixture",
        type: "openAgentHubEeApi",
        data: { baseUrl: instance.fixture.url, token, allowLocalHttp: true },
      });
      const trigger = {
        id: "poll",
        name: "Legacy Poll",
        type: "n8n-nodes-openagenthub.openAgentHubTrigger",
        typeVersion: 1,
        position: [0, 0],
        parameters: {
          sessionId: "fixture-session",
          includeExisting: true,
          pollTimes: { item: [{ mode: "everyMinute" }] },
        },
        credentials: { openAgentHubEeApi: { id: saved.id, name: saved.name } },
      };
      const workflow = await createWorkflow("AgentHub legacy trigger E2E", [
        trigger,
      ]);
      await page.goto(origin + "/workflow/" + workflow.id);
      const response = page.waitForResponse(
        (r) => r.url().endsWith("/run") && r.request().method() === "POST",
      );
      await testId("execute-workflow-button").click();
      const result = (await (await response).json()).data;
      await expect
        .poll(
          () =>
            instance.fixture.calls.some(
              (c) => c.path === "/api/sessions/fixture-session/messages",
            ),
          { timeout: 15000 },
        )
        .toBe(true);
      if (result.executionId) await waitExecution(result.executionId);
      await testId("canvas-node").filter({ hasText: "Legacy Poll" }).dblclick();
      await expect(testId("output-panel")).toContainText(
        "Fixture legacy message",
        { timeout: 15000 },
      );
    },
  );
  await page.goto(origin + "/workflow/" + goodWorkflowId);
  await writeFile(
    resolve(artifacts, "results.json"),
    JSON.stringify(
      {
        n8n: JSON.parse(
          await readFile(
            resolve(runtime, "node_modules/n8n/package.json"),
            "utf8",
          ),
        ).version,
        plugin: JSON.parse(
          await readFile(resolve(root, "package.json"), "utf8"),
        ).version,
        backend: "controlled HTTP fixture; no live backend verification",
        installation,
        passed: results,
        requests: instance.fixture.calls,
      },
      null,
      2,
    ),
  );
  console.log(
    `${results.length} E2E checks passed. Controlled HTTP fixture; no live backend verification.`,
  );
} catch (error) {
  await writeFile(
    resolve(artifacts, "failure.json"),
    JSON.stringify(
      { installation, passed: results, requests: instance.fixture.calls },
      null,
      2,
    ),
  );
  if (page)
    await writeFile(resolve(artifacts, "failure-page.txt"), await page.locator("body").innerText()).catch(() => {});
  if (page)
    await page
      .screenshot({ path: resolve(artifacts, "failure.png"), fullPage: true })
      .catch(() => {});
  throw error;
} finally {
  if (browser) await browser.close();
  if (process.env.N8N_E2E_KEEP_ALIVE === "1")
    console.log(
      "Keeping disposable instance alive; stop this process to clean up.",
    );
  else await instance.close();
}
