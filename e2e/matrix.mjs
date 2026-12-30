import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { root } from "./runtime.mjs";
for (const runtime of ["e2e", "e2e/modern"])
  for (const upgrade of [false, true]) {
    console.log(
      `n8n runtime ${runtime}: ${upgrade ? "upgrade from 0.3.2" : "fresh npm installation"}`,
    );
    const env = { ...process.env, N8N_E2E_RUNTIME: resolve(root, runtime) };
    if (upgrade) env.N8N_E2E_UPGRADE_FROM = "0.3.2";
    else delete env.N8N_E2E_UPGRADE_FROM;
    const result = spawnSync(process.execPath, [resolve(root, "e2e/run.mjs")], {
      cwd: root,
      env,
      stdio: "inherit",
    });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
