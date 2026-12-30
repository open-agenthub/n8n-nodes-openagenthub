import test from "node:test";
import assert from "node:assert/strict";
import type { IExecuteFunctions, ILoadOptionsFunctions } from "n8n-workflow";
import { OpenAgentHub } from "../nodes/OpenAgentHub/OpenAgentHub.node";
import { buildSessionPayload } from "../nodes/OpenAgentHub/sessionPayload";
import { checkGitAccess, loadOptions } from "../nodes/OpenAgentHub/discovery";
function context(
  params: Record<string, unknown>,
  result: unknown = { id: "s" },
) {
  const calls: Record<string, unknown>[] = [];
  const ctx = {
    getNode: () => ({
      name: "Test",
      type: "test",
      typeVersion: 4,
      parameters: {},
      position: [0, 0],
    }),
    getInputData: () => [{ json: {} }],
    getNodeParameter: (name: string, _index: number, fallback: unknown) =>
      params[name] ?? fallback,
    getCredentials: async () => ({ baseUrl: "https://hub.example" }),
    continueOnFail: () => false,
    helpers: {
      httpRequestWithAuthentication: async (
        credential: string,
        options: Record<string, unknown>,
      ) => {
        assert.equal(credential, "openAgentHubApi");
        calls.push(options);
        return result;
      },
    },
  } as unknown as IExecuteFunctions;
  return { ctx, calls };
}
test("v4 defaults show MCP JSON, Auto Approve and all new actions while v3 is retained", () => {
  const n = new OpenAgentHub();
  assert.equal(n.description.defaultVersion, 4);
  const v4 = n.getNodeType(4).description;
  const fields = v4.properties;
  assert.ok(
    fields.some(
      (p) =>
        p.name === "autoApprove" && p.type === "boolean" && p.default === false,
    ),
  );
  assert.ok(
    fields.some(
      (p) =>
        p.name === "mcpConfigJson" &&
        p.type === "json" &&
        p.displayOptions?.show?.mcpSource?.includes("inline"),
    ),
  );
  assert.ok(!fields.some((p) => p.name === "manualMcpServers"));
  const actions = fields.find((p) => p.name === "operation")!.options!;
  for (const value of ["messages", "gitAccess"])
    assert.ok(actions.some((p) => "value" in p && p.value === value));
  assert.ok(
    n
      .getNodeType(3)
      .description.properties.some((p) => p.name === "manualMcpServers"),
  );
});
test("v4 native payload normalizes pasted MCP and ignores hidden Git/MCP/approval values", () => {
  const { ctx } = context({
    title: "T",
    agent: "Codex",
    repositorySource: "manual",
    connectedRepos: ["invalid stale JSON"],
    autoApprove: true,
    container: { autoApprove: false },
    mcpSource: "inline",
    mcpServerIds: ["stale"],
    mcpConfigJson: '{"docs":{"url":"https://mcp.example/mcp","type":"http"}}',
  });
  const p = buildSessionPayload(ctx, 0);
  assert.equal(p.autoApprove, true);
  assert.deepEqual(p.repos, []);
  assert.deepEqual(p.mcpServerIds, []);
  assert.deepEqual(JSON.parse(String(p.mcpConfigJson)), {
    mcpServers: { docs: { url: "https://mcp.example/mcp", type: "http" } },
  });
  const disabled = context({
    title: "T",
    agent: "Codex",
    mcpSource: "none",
    mcpConfigJson: "invalid stale secret",
    container: { autoApprove: true },
  }).ctx;
  const d = buildSessionPayload(disabled, 0);
  assert.equal(d.autoApprove, false);
  assert.equal(d.mcpConfigJson, undefined);
  for (const value of [
    '{"mcpServers":[]}',
    '{"mcpServers":null}',
    '{"secret":"do-not-echo",',
  ])
    assert.throws(
      () =>
        buildSessionPayload(
          context({ title: "T", agent: "Codex", mcpConfigJson: value }).ctx,
          0,
        ),
      (e) => e instanceof Error && !e.message.includes("do-not-echo"),
    );
});
for (const [delivery, priority, interrupt] of [
  ["queued", false, false],
  ["immediate", true, false],
  ["interrupt", true, true],
] as const)
  test(`v4 ${delivery} message delivery preserves explicit flags`, async () => {
    const { ctx, calls } = context({
      operation: "sendMessage",
      sessionId: "s",
      message: "hello",
      deliveryMode: delivery,
    });
    await new OpenAgentHub().getNodeType(4).execute!.call(ctx);
    assert.deepEqual(calls[0].body, { body: "hello", priority, interrupt });
  });
test("v4 last messages preserves page cursor, validates bounds and uses remote PAT route", async () => {
  const page = { messages: [{ id: "m" }], nextCursor: "older" };
  const { ctx, calls } = context(
    {
      operation: "messages",
      sessionId: "s",
      messageLimit: 37,
      messageCursor: "opaque-cursor",
    },
    page,
  );
  const out = await new OpenAgentHub().getNodeType(4).execute!.call(ctx);
  assert.deepEqual(out[0][0].json, page);
  assert.equal(
    calls[0].url,
    "https://hub.example/api/remote/sessions/s/messages",
  );
  assert.deepEqual(calls[0].qs, { limit: 37, cursor: "opaque-cursor" });
  for (const limit of [0, 101, 1.5])
    await assert.rejects(
      new OpenAgentHub().getNodeType(4).execute!.call(
        context({
          operation: "messages",
          sessionId: "s",
          messageLimit: limit,
        }).ctx,
      ),
    );
  await assert.rejects(
    new OpenAgentHub()
      .getNodeType(4)
      .execute!.call(
        context({ operation: "messages", sessionId: "s" }, []).ctx,
      ),
    /Invalid message page/,
  );
});
test("v4 Git access reports permission failures without exposing headers or response data", async () => {
  const { ctx } = context({});
  ctx.helpers.httpRequestWithAuthentication = async () => {
    throw Object.assign(new Error("private token marker"), { httpCode: "403" });
  };
  const result = await checkGitAccess(ctx);
  assert.equal(result.accessible, false);
  assert.equal(result.httpStatus, 403);
  assert.match(String(result.message), /Restricted tokens/);
  assert.ok(!JSON.stringify(result).includes("private token marker"));
});
test("empty repository selection never makes an unnecessary failing Git request", async () => {
  const ctx = {
    getNode: () => ({ typeVersion: 4 }),
    getCurrentNodeParameter: () => [],
    getCredentials: () => {
      throw Error("must not fetch");
    },
  } as unknown as ILoadOptionsFunctions;
  assert.deepEqual(await loadOptions.getRepositories.call(ctx), []);
});

test("v4 MCP accepts object expressions without leaking invalid configuration", () => {
  const payload = buildSessionPayload(
    context({
      title: "T",
      agent: "Codex",
      mcpConfigJson: { mcpServers: { docs: { url: "https://mcp.example" } } },
    }).ctx,
    0,
  );
  assert.deepEqual(JSON.parse(String(payload.mcpConfigJson)), {
    mcpServers: { docs: { url: "https://mcp.example" } },
  });
  assert.throws(
    () =>
      buildSessionPayload(
        context({
          title: "T",
          agent: "Codex",
          mcpConfigJson: { unsupported: "secret-marker" },
        }).ctx,
        0,
      ),
    (e) => e instanceof Error && !e.message.includes("secret-marker"),
  );
});
