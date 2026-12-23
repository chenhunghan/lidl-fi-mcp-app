/** Builds the command, one file with everything it needs, and its libraries' licences beside it. */
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const OUT = process.argv[2] ?? "dist";
const { metafile } = await build({
  entryPoints: ["src/index.ts"],
  outfile: `${OUT}/index.js`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // Libraries written for require() need one in an ES module
  banner: { js: "#!/usr/bin/env node\nimport { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});
chmodSync(`${OUT}/index.js`, 0o755);

// Their licences ask for a copy wherever the code goes
const folders = Object.entries(Object.values(metafile.outputs)[0].inputs)
  .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
  .map(([file]) => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file)?.[1])
  .filter(Boolean);
const licences = [...new Set(folders)].sort().map((folder) => {
  const pkg = JSON.parse(readFileSync(`${folder}/package.json`, "utf8"));
  const texts = readdirSync(folder)
    .filter((f) => /^(licen[cs]e|notice)/i.test(f) && existsSync(`${folder}/${f}`))
    .map((f) => readFileSync(`${folder}/${f}`, "utf8").trim());
  if (!texts.length && !pkg.license) throw new Error(`${folder} doesn't say its licence`);
  return [`${pkg.name} ${pkg.version}`, ...(texts.length ? texts : [`${pkg.license}. The package comes without the text.`])].join("\n\n");
});
const all = [readFileSync("THIRD_PARTY_NOTICES.txt", "utf8").trim(), ...licences];
writeFileSync(`${OUT}/LICENSES.txt`, `index.js contains these libraries.\n\n${all.join(`\n\n${"-".repeat(72)}\n\n`)}\n`);
