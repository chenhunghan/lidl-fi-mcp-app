/** The whole way in a real browser, as a person goes it: from the server's plain address, by the pages' own links and buttons. Each page is checked against WCAG 2.2 AA, and on a narrow screen. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type Browser, type BrowserContextOptions, chromium, type Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { WORDS as SIGN_IN } from "../../src/signin/pages.js";
import { WORDS } from "../../src/worker/words.js";
import { call } from "../support/computer.js";
import { PIN, server } from "../support/server.js";
import { later } from "../support/setup.js";

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

let browser: Browser;
// It finds no other computer than this one, whatever a page or a test does: Playwright lets redirects past its routes
beforeAll(async () => void (browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] })));
afterAll(() => browser?.close());

async function person(options: BrowserContextOptions) {
  const at = await server();
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"], ...options });
  later(() => context.close());
  const errors: string[] = [];
  context.on("console", (m) => m.type() === "error" && !/status of 400/.test(m.text()) && errors.push(m.text()));
  // In the place of Lidl's own page, where the person signs in; and what that leads to
  let answer = "";
  await context.route("**/lidl/go", async (route) => {
    const to = (await route.fetch({ maxRedirects: 0 })).headers()["location"];
    answer = at.lidl.signInAt(to ?? "");
    return route.fulfill({ contentType: "text/html", body: "<h1>Lidl</h1>" });
  });
  /** On the page with this heading, which everyone can use */
  const on = async (page: Page, title: string) => {
    await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor();
    // Evaluated by the test, so the page's CSP doesn't hold it back
    await page.evaluate(AXE);
    const problems = await page.evaluate(async () => {
      const { axe, document } = globalThis as unknown as { document: unknown; axe: { run(d: unknown, o: object): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } };
      return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`);
    });
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 640 });
    const wide = (await page.evaluate("document.documentElement.scrollWidth")) as number;
    await page.setViewportSize(size);
    expect({ title, problems, wide }).toEqual({ title, problems: [], wide: 320 });
  };
  return { at, context, errors, on, answer: () => answer, clipboard: (page: Page) => page.evaluate("navigator.clipboard.readText()") };
}

test.each([
  ["fi", "fi-FI", "dark"],
  ["en", "en-GB", "light"],
] as const)("a new server, on a Mac, in %s: signs in at Lidl, connects an assistant, and asks", async (language, locale, colorScheme) => {
  const w = WORDS[language];
  const { at, context, errors, on, answer, clipboard } = await person({ locale, colorScheme, userAgent: MAC });
  const page = await context.newPage();

  // The only address that the person types
  await page.goto(at.origin);
  await on(page, w.enterPin);
  await page.getByLabel(w.pin).fill(PIN);
  await page.keyboard.press("Enter");
  await on(page, w.mayIt);
  for (const more of await page.locator("summary").all()) await more.click();
  await on(page, w.mayIt);
  await page.getByRole("button", { name: w.goOn }).click();
  await on(page, w.macTitle);
  await page.getByRole("link", { name: w.copy }).click();
  await on(page, w.signInTitle);
  expect(await clipboard(page)).toBe(`curl -fsS ${at.origin}/mac | sh`);
  const [lidl] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: w.signIn }).click()]);
  await lidl.getByRole("heading", { name: "Lidl" }).waitFor();
  expect(await lidl.evaluate("[document.referrer, window.opener]")).toEqual(["", null]);

  // What the small app does: it opens the same answer at the server
  const finish = await context.newPage();
  await finish.goto(`${at.origin}/lidl/back?${answer().split("?")[1]}`);
  await on(finish, w.done);
  // Loading it again only says it again
  await finish.reload();
  await on(finish, w.done);
  expect(at.lidl.heard.filter((h) => h.form.get("grant_type") === "authorization_code")).toHaveLength(1);

  await finish.getByRole("link", { name: w.connectOne }).click();
  await on(finish, w.which);
  await finish.getByRole("link", { name: "Claude" }).click();
  await on(finish, w.copyAddress);
  await finish.getByRole("link", { name: w.copy }).click();
  await on(finish, w.addIn("Claude"));
  expect(await clipboard(finish)).toBe(`${at.origin}/mcp`);

  // In the place of Claude, where the person adds it: it sends them to the server, and gets them back
  const app = await at.asking();
  let back = "";
  await context.route("https://claude.ai/**", (route) => {
    const url = route.request().url();
    if (!url.includes("code=")) return route.fulfill({ contentType: "text/html", body: `<a href="${at.origin}${app.page.replaceAll("&", "&#38;")}">Connect</a>` });
    back = url;
    return route.fulfill({ body: "back" });
  });
  const [claude] = await Promise.all([context.waitForEvent("page"), finish.getByRole("link", { name: w.open("Claude") }).click()]);
  await claude.getByRole("link", { name: "Connect" }).click();
  await on(claude, w.letUse("Claude"));
  await claude.getByLabel(w.pin).fill("0000");
  await claude.keyboard.press("Enter");
  await claude.getByText(w.wrongPin).waitFor();
  await on(claude, w.letUse("Claude"));
  // The cursor is in the field that was wrong
  await claude.keyboard.type(PIN);
  await claude.keyboard.press("Enter");
  await claude.waitForURL("https://claude.ai/**");
  const client = await at.assistant((await app.exchange(new URL(back).searchParams.get("code")!)).access_token);
  expect(await call(client, "lidl_receipts")).toContain("#3 ");

  await page.goto(`${at.origin}/settings`);
  await on(page, w.settings);
  await page.getByRole("link", { name: w.assistants }).click();
  await on(page, w.whoCan);
  expect(errors).toEqual([]);
});

test("on Windows, from an assistant that's already connected: finishes by hand", async () => {
  const [w, s] = [WORDS.en, SIGN_IN.en];
  const { at, context, errors, on, answer } = await person({ locale: "en-US", userAgent: WINDOWS });
  const page = await context.newPage();
  // The address that the assistant said
  await page.goto(/https?:\S+/.exec(await call(await at.assistant(), "lidl_sign_in"))![0]);
  await page.getByLabel(w.pin).fill(PIN);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: w.goOn }).click();
  await on(page, s.handTitle);
  const [lidl] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: s.page }).click()]);
  await lidl.getByRole("heading", { name: "Lidl" }).waitFor();
  await page.getByLabel(s.address).fill("https://accounts.lidl.com/");
  await page.keyboard.press("Enter");
  await page.getByText(s.notThat).waitFor();
  await on(page, s.handTitle);
  await page.keyboard.type(answer());
  await page.keyboard.press("Enter");
  await on(page, w.done);
  await page.getByText(w.example).waitFor();
  expect(errors).toEqual([]);
});

test("on a phone: says to use a computer, before any PIN", async () => {
  const { at, context, on } = await person({ locale: "en-US", userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36" });
  const page = await context.newPage();
  await page.goto(at.origin);
  await on(page, WORDS.en.computerFirst);
  expect(await page.getByRole("textbox").count()).toBe(0);
});
