import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

export const WORKER = resolve(".wrangler/test-bundle");

/** The command and the server as people run them, built once for the tests that start them. Nothing is uploaded. */
export default function build(): void {
  const run = (...args: string[]) => execFileSync(process.execPath, args, { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false" } });
  run("scripts/build.mjs");
  run("node_modules/wrangler/bin/wrangler.js", "deploy", "--dry-run", "--outdir", WORKER);
}
