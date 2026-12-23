/** A second process that asks Lidl for the receipts, built from the source for the tests that kill it. */
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import "./offline.mjs";

const out = mkdtempSync(join(resolve("node_modules"), ".ask-"));
try {
  await build({ stdin: { contents: `export * from "./src/lidl/client.ts"; export * from "./src/files.ts";`, resolveDir: resolve("."), loader: "ts" }, outfile: join(out, "ask.mjs"), bundle: true, platform: "node", format: "esm", logLevel: "error" });
  const { Lidl, openStore, thisComputer } = await import(join(out, "ask.mjs"));
  rmSync(out, { recursive: true });
  const lidl = new Lidl(openStore(process.argv[2]), thisComputer(process.argv[2]), { gapMs: 0 });
  await lidl.tickets(1);
} finally {
  rmSync(out, { recursive: true, force: true });
}
process.disconnect();
