import { createServer } from "node:http";
export const token = "oah_synthetic_browser_fixture_only";
export async function startFixture() {
  const calls = [];
  const state = {
    gitStatus: 200,
    credentialStatus: 200,
    noProviders: false,
    messagesStatus: 200,
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      let raw = "";
      for await (const chunk of req) raw += chunk;
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401).end();
        return;
      }
      const body = raw ? JSON.parse(raw) : undefined;
      calls.push({
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        body,
      });
      res.setHeader("Content-Type", "application/json");
      const send = (value) => res.end(JSON.stringify(value));
      if (url.pathname === "/api/sessions")
        return send([{ id: "fixture-session" }]);
      if (url.pathname === "/api/projects")
        return send([{ id: "project-fixture", name: "Fixture Project" }]);
      if (url.pathname === "/api/mcp-servers")
        return send([{ id: "mcp-fixture", name: "Fixture MCP" }]);
      if (url.pathname === "/api/credentials/accounts")
        return send({ Codex: [{ id: "login-codex", label: "Fixture Codex" }] });
      if (url.pathname === "/api/credentials") return send({ gitPats: [] });
      if (url.pathname === "/api/agents/allowed")
        return send({ agents: ["Codex", "Claude"] });
      if (url.pathname === "/api/sessions/fixture-session/messages") {
        if (state.messagesStatus !== 200) {
          res.writeHead(state.messagesStatus).end();
          return;
        }
        return send([
          {
            id: "message-1",
            body: "Fixture legacy message",
            createdAt: "2026-01-01T00:00:00Z",
          },
        ]);
      }
      if (url.pathname === "/api/remote/credentials") {
        if (state.credentialStatus !== 200) {
          res.writeHead(state.credentialStatus).end();
          return;
        }
        return send({
          accounts: {
            Codex: [{ id: "login-codex", label: "Fixture Codex" }],
            Claude: [{ id: "login-claude", label: "Fixture Claude" }],
          },
          gitPats: [{ id: "pat-github", kind: "github", host: "github.com" }],
        });
      }
      if (
        url.pathname.startsWith("/api/remote/git/") &&
        state.gitStatus !== 200
      ) {
        res
          .writeHead(state.gitStatus)
          .end(JSON.stringify({ error: "fixture denial" }));
        return;
      }
      if (url.pathname.endsWith("/git/providers"))
        return send(
          state.noProviders
            ? []
            : [
                {
                  id: "github",
                  displayName: "Fixture GitHub",
                  connected: true,
                  username: "fixture",
                },
                {
                  id: "gitlab",
                  displayName: "Disconnected GitLab",
                  connected: false,
                },
              ],
        );
      if (url.pathname.endsWith("/git/projects"))
        return send(
          [
            {
              name: "demo",
              fullName: "fixture/demo",
              url: "https://github.com/fixture/demo.git",
              defaultBranch: "main",
              providerId: "github",
            },
            {
              name: "second",
              fullName: "fixture/second",
              url: "https://github.com/fixture/second.git",
              defaultBranch: "develop",
              providerId: "github",
            },
          ].filter((r) => r.fullName.includes(url.searchParams.get("q") || "")),
        );
      if (url.pathname === "/api/remote/projects")
        return send([
          {
            id: "project-fixture",
            name: "Fixture Project",
            color: "#333333",
            sortOrder: 0,
          },
        ]);
      if (url.pathname === "/api/remote/mcp-servers")
        return send([{ id: "mcp-fixture", name: "Fixture MCP" }]);
      if (url.pathname === "/api/remote/sessions" && req.method === "POST")
        return send({
          id: "fixture-session",
          title: body.title,
          phase: "Running",
        });
      if (url.pathname === "/api/remote/sessions")
        return send([
          { id: "fixture-session", title: "Fixture Session", phase: "Running" },
        ]);
      const session = "/api/remote/sessions/fixture-session";
      if (url.pathname === session && req.method === "GET")
        return send({ id: "fixture-session", phase: "Running" });
      if (url.pathname === session && req.method === "PATCH")
        return send({ id: "fixture-session", title: body.title });
      if (url.pathname === session && req.method === "DELETE") {
        res.writeHead(204).end();
        return;
      }
      if (
        [session + "/pause", session + "/resume"].includes(url.pathname) &&
        req.method === "POST"
      ) {
        res.writeHead(204).end();
        return;
      }
      if (url.pathname === session + "/credential" && req.method === "PATCH") {
        res.writeHead(204).end();
        return;
      }
      if (url.pathname === session + "/transcript" && req.method === "GET")
        return send({ text: "Fixture transcript", offset: 0, nextOffset: 18 });
      if (url.pathname === session + "/messages" && req.method === "GET")
        return send({
          messages: [
            {
              id: url.searchParams.get("cursor")
                ? "older-message"
                : "latest-message",
              body: "Fixture inbox message",
            },
          ],
          nextCursor: url.searchParams.get("cursor") ? null : "older-page",
        });
      if (url.pathname === session + "/messages" && req.method === "POST")
        return send({ id: "message-2", body: body.body });
      if (url.pathname === session + "/shares" && req.method === "GET")
        return send({ users: [], links: [] });
      if (
        [session + "/shares/users", session + "/shares/links"].includes(
          url.pathname,
        ) &&
        req.method === "POST"
      )
        return send({ id: "fixture-link", role: body.role });
      if (
        [
          session + "/shares/users/reader%40example.invalid",
          session + "/shares/links/fixture-link",
        ].includes(url.pathname) &&
        req.method === "DELETE"
      ) {
        res.writeHead(204).end();
        return;
      }
      res
        .writeHead(404)
        .end(JSON.stringify({ error: "Unimplemented fixture route" }));
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    calls,
    state,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
