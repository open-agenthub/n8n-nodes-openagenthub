import { startRuntime } from "./runtime.mjs";
const instance = await startRuntime();
console.log(
  "Ready. Synthetic fixture only; no production API token is loaded.",
);
process.on("SIGTERM", async () => {
  await instance.close();
  process.exit();
});
process.on("SIGINT", async () => {
  await instance.close();
  process.exit();
});
