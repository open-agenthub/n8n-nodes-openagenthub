import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, writeFile, mkdir, readFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startFixture } from "./fixture.mjs";
export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const runtime = resolve(
  process.env.N8N_E2E_RUNTIME || resolve(root, "e2e"),
);
export async function startRuntime() {
  const home = await mkdtemp(resolve(tmpdir(), "oah-n8n-e2e-"));
  // Exercise the distributable archive, including icons and credential declarations.
  const packed = JSON.parse(
    execFileSync(
      "npm",
      ["pack", "--ignore-scripts", "--json", "--pack-destination", home],
      { cwd: root, encoding: "utf8" },
    ),
  )[0];
  for (const file of packed.files) {
    assert.ok(
      ["LICENSE", "README.md", "package.json"].includes(file.path) ||
        file.path.startsWith("dist/nodes/") ||
        file.path.startsWith("dist/credentials/"),
      `Unexpected distributable file: ${file.path}`,
    );
  }
  const manifest = JSON.parse(
    await readFile(resolve(root, "package.json"), "utf8"),
  );
  const paths = new Set(packed.files.map((file) => file.path));
  for (const path of [
    ...manifest.n8n.nodes,
    ...manifest.n8n.credentials,
    "dist/nodes/OpenAgentHub/openagenthub.png",
    "dist/credentials/openagenthub.png",
  ])
    assert.ok(paths.has(path), `Missing distributable file: ${path}`);
  const installDir = resolve(home, ".n8n/nodes");
  await mkdir(installDir, { recursive: true });
  await mkdir(resolve(home, ".n8n/custom"), { recursive: true });
  await writeFile(
    resolve(installDir, "package.json"),
    JSON.stringify({ name: "oah-n8n-test-install", private: true }),
    { mode: 0o600 },
  );
  const args = [
    "install",
    "--prefix",
    installDir,
    "--bin-links=false",
    "--install-strategy=shallow",
    "--ignore-scripts=true",
    "--package-lock=false",
    "--audit=false",
    "--fund=false",
  ];
  if (process.env.N8N_E2E_UPGRADE_FROM)
    execFileSync(
      "npm",
      [...args, "n8n-nodes-openagenthub@" + process.env.N8N_E2E_UPGRADE_FROM],
      { cwd: home, stdio: "pipe" },
    );
  execFileSync("npm", [...args, resolve(home, packed.filename)], {
    cwd: home,
    stdio: "pipe",
  });
  const fixture = await startFixture();
  const port = process.env.N8N_E2E_PORT || "3000";
  const child = spawn(
    process.execPath,
    [resolve(runtime, "node_modules/n8n/bin/n8n"), "start"],
    {
      env: {
        ...process.env,
        N8N_USER_FOLDER: home,
        N8N_CUSTOM_EXTENSIONS: resolve(home, ".n8n/custom"),
        DB_TYPE: "sqlite",
        DB_SQLITE_DATABASE: "database.sqlite",
        N8N_PORT: port,
        N8N_LISTEN_ADDRESS: "0.0.0.0",
        N8N_SECURE_COOKIE: "false",
        N8N_DIAGNOSTICS_ENABLED: "false",
        N8N_VERSION_NOTIFICATIONS_ENABLED: "false",
        N8N_PERSONALIZATION_ENABLED: "false",
        N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const log = createWriteStream(resolve(home, "runtime.log"), { mode: 0o600 });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  const info = { home, pid: child.pid, fixtureUrl: fixture.url, port };
  await writeFile("/tmp/oah-e2e-runtime.json", JSON.stringify(info), {
    mode: 0o600,
  });
  console.log(`Disposable n8n :${port}; runtime log: ${home}/runtime.log`);
  let exited = false;
  child.on("exit", () => {
    exited = true;
  });
  let stopping;
  const close = () =>
    (stopping ??= (async () => {
      if (!exited) {
        await new Promise((resolveExit) => {
          const deadline = setTimeout(() => child.kill("SIGKILL"), 5000);
          child.once("exit", () => {
            clearTimeout(deadline);
            resolveExit();
          });
          child.kill("SIGTERM");
        });
      }
      await fixture.close();
      log.end();
    })());
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, async () => {
      await close();
      process.exit(130);
    });
  try {
    const deadline = Date.now() + 90000;
    for (;;) {
      if (exited) throw Error(`n8n exited; inspect ${home}/runtime.log`);
      try {
        const r = await fetch(`http://127.0.0.1:${port}/healthz/readiness`, {
          signal: AbortSignal.timeout(2000),
        });
        if (r.ok) break;
      } catch {}
      if (Date.now() > deadline) throw Error("n8n readiness timeout");
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch (e) {
    await close();
    throw e;
  }
  return { ...info, fixture, close };
}
