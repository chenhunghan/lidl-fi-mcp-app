/** What the Deploy to Cloudflare button, the releases and people's copies read. */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parse } from "../../scripts/merge-wrangler.mjs";
import { TERMS_URL } from "../../src/signin/pages.js";
import { LIMITS } from "../../src/worker/vault.js";
import { WORDS } from "../../src/worker/words.js";

const read = (path: string) => readFileSync(path, "utf8");
const NAME = "lidl-fi-mcp-app";
const wrangler = parse(read("wrangler.jsonc"));
const pkg = JSON.parse(read("package.json"));

describe("the Deploy to Cloudflare button", () => {
  test("asks for OWNER_PIN only, prefills nothing, and says what each field is", () => {
    const asked = read(".dev.vars.example").split("\n").filter((l) => /^\s*[A-Z_]+\s*=/.test(l));
    expect(asked).toEqual(["OWNER_PIN="]);
    expect(Object.keys(pkg.cloudflare.bindings).sort()).toEqual(["OAUTH_KV", "OWNER_PIN"]);
    expect(pkg.cloudflare.bindings.OWNER_PIN.description).toContain(`at least ${LIMITS.leastPin} characters`);
    expect(LIMITS.leastPin).toBeLessThanOrEqual(6);
    expect(wrangler.vars).toBeUndefined();
  });

  // Never change these: a copy would lose its receipts and sign-in, or not deploy any more
  test("makes the storage under the names that copies have", () => {
    expect(wrangler.kv_namespaces).toEqual([{ binding: "OAUTH_KV" }]);
    expect(wrangler.durable_objects.bindings).toEqual([{ name: "LIDL", class_name: "LidlPlus" }]);
    expect(wrangler.migrations).toEqual([{ tag: "v1", new_sqlite_classes: ["LidlPlus"] }]);
  });

  test("gives an address, and keeps no logs", () => {
    expect(wrangler.workers_dev).toBe(true);
    expect(wrangler.observability).toEqual({ enabled: false, logs: { enabled: false, invocation_logs: false } });
    expect(wrangler.upload_source_maps).toBe(false);
  });

  test("runs no build of its own: Cloudflare runs a script named build before each deploy", () => {
    expect(pkg.scripts.build).toBeUndefined();
    expect(pkg.scripts.deploy).toMatch(/^node scripts\/update-bootstrap\.mjs && wrangler deploy /);
  });
});

describe("releases", () => {
  const config = JSON.parse(read("release-please-config.json"));

  test("are tagged as the update workflow looks for them", () => {
    expect(pkg.name).toBe(NAME);
    expect(config["release-type"]).toBe("node");
    expect(Object.keys(config.packages)).toEqual(["."]);
    expect(config["include-component-in-tag"]).not.toBe(false);
    expect(read(`docs/update-${NAME}.yml`)).toContain(`refs/tags/${NAME}-v$1`);
    expect(JSON.parse(read(".release-please-manifest.json"))).toEqual({ ".": pkg.version });
  });

  // People's copies have no .github/ of this repository
  test.skipIf(!existsSync(".github/workflows/release-please.yml"))("are made only here, and not published to npm", () => {
    const workflow = read(".github/workflows/release-please.yml");
    expect(workflow).toContain(`if: github.repository == 'chenhunghan/${NAME}'`);
    expect(workflow).not.toContain("npm publish");
    expect(pkg.private).toBe(true);
  });
});

describe("README.md", () => {
  const text = read("README.md");
  const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);

  test("says before how to get it that it's unofficial, what Lidl's rule is, what Lidl could do, and what wasn't tried", () => {
    expect(text.slice(0, text.indexOf("\n## "))).toContain("**Unofficial.**");
    const before = text.slice(0, text.indexOf("deploy.workers.cloudflare.com"));
    for (const said of [TERMS_URL, "On kiellettyä antaa kolmansille osapuolille pääsy tilillesi.", "Lidl could end your membership", "run your own copy, for your own account", "Not tried yet"]) expect(before).toContain(said);
  });

  test("has the button for this repository, and links only to what's there", () => {
    expect(links).toContain(`https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/${NAME}`);
    const headings = [...text.matchAll(/^#+ (.+)$/gm)].map((m) => `#${m[1]!.toLowerCase().replace(/[^\p{L}\d -]/gu, "").replaceAll(" ", "-")}`);
    for (const link of links.filter((l) => !l.startsWith("https://"))) expect(link.startsWith("#") ? headings.includes(link) : existsSync(link), link).toBe(true);
  });

  test("names the pages and buttons as they are", () => {
    for (const name of [WORDS.en.settings, WORDS.en.updates, WORDS.en.deleteAll]) expect(text).toContain(`**${name}**`);
    expect(text).toMatch(new RegExp(`OWNER_PIN\\*\\*.*at least ${LIMITS.leastPin} characters`));
    // Until the name on npm is ours, anyone could take it
    expect(text).not.toMatch(/npx (-y )?lidl/);
  });
});
