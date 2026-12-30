# Real n8n browser E2E

This suite installs the **packed community plugin** into a new n8n user folder and drives the real editor and execution engine with Chromium. A strict loopback HTTP fixture stands in for AgentHub. No production credential is used. It checks an actual npm installation of the package archive, not a TypeScript mock or a custom-extension-only installation.

## Run

Use Node 24 (also used in CI). The workflows pin Ubuntu 24.04 because Playwright 1.58.2 does not support Ubuntu 26.04, which `ubuntu-latest` can now select:

```sh
npm ci --ignore-scripts
npm run build
npm ci --prefix e2e --ignore-scripts --legacy-peer-deps
npm rebuild --prefix e2e sqlite3
e2e/node_modules/.bin/playwright install --with-deps chromium
npm run test:e2e
```

A successful run exits zero. Any assertion or browser/runtime startup failure exits nonzero and prevents publishing. Both GitHub workflows run this suite before publishing is possible. The SQLite rebuild is the only dependency lifecycle build explicitly invoked after installation.

`artifacts/e2e/results.json` records passed groups and fixture requests (no Authorization headers). Screenshots show synthetic data. On failure, `failure.png` and the printed private runtime-log path aid diagnosis. Browser traces and videos are intentionally disabled. Never run this fixture suite with a production token.

Each compatibility runtime has its own lockfile so n8n's host dependencies do not enter the plugin's published dependency graph. The n8n 2.16.1 runtime's Zod override keeps n8n's schema classes in one copy; otherwise n8n can fail on startup while masking a schema error as a missing module. The LangGraph checkpoint override retains compatibility with this n8n version. Neither override is shipped in the plugin.

## Visible session browser

Start the integrated browser, obtain its current CDP endpoint and allow browser-to-agent port 3000. Use the actual workspace-pod IP, not the browser pod's localhost:

```sh
N8N_E2E_CDP=http://BROWSER_POD_IP:9222 \
N8N_E2E_BROWSER_URL=http://WORKSPACE_POD_IP:3000 \
N8N_E2E_KEEP_ALIVE=1 npm run test:e2e
```

The CDP mode reuses the active session tab. Omit `N8N_E2E_KEEP_ALIVE` to stop the disposable runtime and fixture after the run. With keep-alive enabled, the all-operations workflow remains open for inspection; stop the test process with Ctrl+C to stop the services. The synthetic owner is `e2e@example.invalid`, password `DisposableE2e123!`. These are disposable test credentials only.

`npm run e2e:start` starts a fresh, empty local instance with the packed plugin and loopback fixture for manual inspection. `/tmp/oah-e2e-runtime.json` identifies its private user folder, process ID and fixture URL. Override `N8N_E2E_PORT` if port 3000 is occupied. `N8N_E2E_RUNTIME` can select an existing isolated installation containing the same pinned runtime dependencies.

## Coverage and limits

- Real n8n credential-testing endpoint: valid authentication and HTTP 401.
- Browser changes between Claude/Codex and the corresponding saved login accounts.
- Stored Git PAT selection, connected OAuth provider selection, repository search and multiselect. The recorded create payload must preserve both provider IDs, clone URLs and default branches.
- Version 3's existing manual Project ID and MCP-server fields, plus safe execution defaults.
- Real n8n dynamic-option endpoint: actionable HTTP 403/404 Git errors and version 2 catalog compatibility.
- Browser-started workflow executing all 15 operations offered by version 3: creation, reading/listing, updating, account switching, messaging, transcript, sharing/revocation, pause/resume and deletion. The fixture accepts exact paths and methods and assertions inspect bodies/query parameters.
- Deletion without explicit confirmation fails before any DELETE request.
- Browser-started create/get/delete workflows using versions 1 and 2.
- Legacy JWT polling trigger: a synthetic message must appear in the editor's output panel.

n8n adds a `Custom API Call` menu action itself; that action opens n8n's HTTP Request flow and is excluded from the plugin-operation matrix. Version 3 currently does not offer conversation or paginated message reads, project/MCP catalog pickers, or a PAT polling trigger. This suite does not add those features or imply that they exist.

`../scripts/test-credential-http.cjs`, also run in CI, separately checks the actual n8n CredentialTestContext and local HTTP servers for valid metadata, denial, HTML, redirects (no forwarding) and a stalled response (10-second deadline).

These are **real-browser / real-n8n tests against a controlled API fixture**. They do not prove a deployed AgentHub's OAuth connections, token scope, licence, Kubernetes lifecycle or public network reachability. Existing unit tests cover polling deduplication/state isolation. The browser trigger check proves one manual poll, not a long-running schedule.

The pinned n8n 2.16.1 host is a disposable compatibility-test environment, not a production deployment recommendation. Its isolated dependency audit has upstream findings; it is not included in the plugin's production audit or distributable. Update the host and lockfile as a separately tested change.

## Version 0.4 installation and runtime matrix

The default test now runs an actual `npm install` of the archive using n8n's shallow-install flags. It no longer unpacks the archive manually or injects a peer symlink. `n8n-workflow` is an optional host peer: a fresh plugin installation must not pull a different runtime major into the community-node folder. Runtime class values are resolved from n8n's entry module so that old private peer copies cannot override the host's classes/Zod version.

Install both locked test hosts, then run all four cases:

```sh
npm ci --prefix e2e/modern --ignore-scripts --legacy-peer-deps
npm rebuild --prefix e2e/modern sqlite3
npm run test:e2e:matrix
```

The matrix tests n8n 2.16.1 and 2.50.22, each as a fresh npm installation and an upgrade from published plugin 0.3.2. Each case runs 13 browser/API groups, including the new v4 MCP JSON form, visible Auto Approve setting, Git access diagnosis, latest/older message pages and queued/immediate/interrupt delivery flags. Results and synthetic screenshots are stored separately under `artifacts/e2e/<n8n-version>-<fresh|upgrade>/`.
