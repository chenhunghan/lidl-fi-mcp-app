/** A pressed button until the next page comes (`BUSY_SCRIPT` in src/html.ts), in a browser. */
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { copyButton, page as pageOf, takesLong } from "../../src/html.js";
import { WORDS } from "../../src/signin/pages.js";
import { OFFLINE, presses, wcagProblems } from "../support/browser.js";
import { until } from "../support/setup.js";

const ONE_MOMENT = { en: "One moment…", fi: "Hetki…" };
const COPIES = { copy: "Copy", copied: "Copied", copiedByHand: "I copied it" };

let server: Server;
let origin: string;
let browser: Browser;
/** What was sent to `/held`, which never answers */
let held: string[] = [];

/** `/en` and `/fi`: a form with a button that takes long, and one with a button that doesn't. `?to=/done` gets an answer. */
function answer(url: URL): Response {
  const language = url.pathname === "/fi" ? "fi" : "en";
  if (url.pathname === "/done") return pageOf({ language, title: "Done" });
  const w = WORDS[language];
  const form = (inside: string) => `<form method="post" action="${url.searchParams.get("to") ?? "/held"}">${inside}</form>`;
  const copies = url.searchParams.has("copies");
  return pageOf({
    language,
    title: w.handTitle,
    copies,
    body: `${copies ? `<p class="say">text</p>${copyButton(COPIES, "text", "/done")}` : ""}
<div class="end">${form(copies ? "" : `<button class="go"${takesLong(w.signingIn, w.stillSigningIn)}>${w.finish}</button>`)}${form(`<button class="quiet" name="choice" value="no">${w.no}</button>`)}</div>`,
  });
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", origin);
    if (url.pathname === "/held") {
      let body = "";
      return void req.on("data", (d) => (body += d)).once("end", () => held.push(body));
    }
    const page = answer(url);
    // Browsers keep no page that says "no-store" for their Back button, or only some do
    if (url.searchParams.has("keep")) page.headers.delete("Cache-Control");
    void page.text().then((html) => res.writeHead(page.status, Object.fromEntries(page.headers)).end(html));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch(OFFLINE);
});
afterAll(async () => {
  await browser?.close();
  server.closeAllConnections();
  server.close();
});

/** Tells the page that a form was sent, without sending it: a browser asks nothing of a page whose answer is on its way. */
const sent = (page: Page, button: string) =>
  page.evaluate(`{ const submitter = document.querySelector("${button}"); submitter.focus(); submitter.form.dispatchEvent(new SubmitEvent("submit", { submitter, bubbles: true, cancelable: true })); }`);

/** What a screen reader finds: each thing's role and name. */
async function heard(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  await cdp.detach();
  return nodes.filter((n) => !n.ignored).map((n) => ({ role: n.role?.value as string, name: n.name?.value as string, is: Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value.value as unknown])) }));
}
/** How many times it says this. */
const says = async (page: Page, words: string) => (await heard(page)).filter((n) => n.role === "StaticText" && n.name === words).length;

/** Opens a page whose time stands still until the test moves it: by itself, Playwright's clock goes on. */
const stopped = async (page: Page, url: string) => {
  await page.clock.install({ time: 0 });
  await page.goto(url);
  await page.clock.pauseAt(3_600_000);
};

/** The contrast between a button's words and the button, as WCAG counts it. */
const CONTRAST = `(() => {
  const light = (color) => { const [r, g, b] = color.match(/[\\d.]+/g).map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05; };
  const words = document.querySelector(".busy");
  const [a, b] = [light(getComputedStyle(words).color), light(getComputedStyle(words.parentElement).backgroundColor)];
  return Math.max(a, b) / Math.min(a, b);
})()`;

test("a page has only the scripts that it needs, each allowed by its hash", async () => {
  const form = `<form method="post"><button>Next</button></form>`;
  for (const [body, copies, count] of [["<p>Hello</p>", false, 0], [form, false, 1], ["", true, 1], [form, true, 2]] as const) {
    const res = pageOf({ language: "en", title: "Title", body, copies });
    const scripts = [...(await res.text()).matchAll(/<script>([^]*?)<\/script>/g)].map(([, source]) => source!);
    expect(scripts).toHaveLength(count);
    const allowed = scripts.map((s) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`).join(" ");
    expect(res.headers.get("Content-Security-Policy")).toBe(`default-src 'none';${allowed && ` script-src ${allowed};`} style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
  }
});

describe.each(["en", "fi"] as const)("a pressed button, in %s", (language) => {
  const w = WORDS[language];

  test.each(["light", "dark"] as const)("says that its answer is on its way, for everyone, when it's %s", async (colorScheme) => {
    const context = await browser.newContext({ colorScheme, reducedMotion: "no-preference" });
    const page = await context.newPage();
    const moving = () => page.evaluate("document.getAnimations().length");
    await page.goto(`${origin}/${language}`);
    const button = page.locator("button.go");
    const size = await button.boundingBox();
    expect(await says(page, w.signingIn)).toBe(0);

    await sent(page, "button.go");
    expect(await page.locator(".busy").innerText()).toBe(w.signingIn);
    expect(await page.evaluate(`getComputedStyle(document.querySelector(".was")).opacity`)).toBe("0");
    expect(await button.boundingBox()).toEqual(size);
    expect(await page.evaluate("document.activeElement.className")).toBe("go");
    expect(await page.evaluate(CONTRAST)).toBeGreaterThan(4.5);
    // Read out once, from a status that was there before; the button keeps its name
    expect(await says(page, w.signingIn)).toBe(1);
    expect(await heard(page)).toContainEqual({ role: "button", name: w.finish, is: expect.objectContaining({ disabled: true, focused: true }) });
    expect(await heard(page)).toContainEqual({ role: "status", name: "", is: expect.objectContaining({ live: "polite", atomic: true }) });

    // Something turns, unless the person wants nothing to move
    expect(await moving()).toBe(1);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await moving()).toBe(0);

    // Last, as it takes a while: after 8 seconds the page says more
    expect(await wcagProblems(page)).toEqual([]);
    await context.close();
  });

  test("says after 8 seconds that it's still going on", async () => {
    const page = await browser.newPage();
    await stopped(page, `${origin}/${language}`);
    await sent(page, "button.go");
    await page.clock.runFor(7_999);
    expect(await says(page, w.stillSigningIn)).toBe(0);
    await page.clock.runFor(1);
    expect(await says(page, w.stillSigningIn)).toBe(1);
    expect(await says(page, w.signingIn)).toBe(0);
    expect((await page.getByText(w.stillSigningIn).boundingBox())!.width).toBeGreaterThan(100);
    expect(await page.locator(".busy").innerText()).toBe(w.signingIn);
    // The check itself needs time to go on
    await page.clock.resume();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await wcagProblems(page)).toEqual([]);
    }
    await page.close();
  });

  test.each(["go", "quiet"])("has room for its words on a small phone with text twice as large (%s)", async (look) => {
    const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
    await page.goto(`${origin}/${language}`);
    // Fonts differ between systems: this is a wide one
    await page.evaluate(`document.documentElement.style.fontSize = "200%"; document.body.style.fontFamily = "Verdana, 'DejaVu Sans'"`);
    const button = page.locator(`button.${look}`);
    const size = await button.boundingBox();
    await sent(page, `button.${look}`);
    expect(await page.locator(".busy").innerText()).toBe(look === "go" ? w.signingIn : ONE_MOMENT[language]);
    expect(await button.boundingBox()).toEqual(size);
    expect(await page.evaluate(`(({ scrollWidth, clientWidth, scrollHeight, clientHeight }) => [scrollWidth - clientWidth, scrollHeight - clientHeight])(document.querySelector(".busy"))`)).toEqual([0, 0]);
    expect(await wcagProblems(page)).toEqual([]);
    await page.close();
  });
});

describe("pressed again", () => {
  test("sends nothing more, from any form of the page", async () => {
    const page = await browser.newPage();
    const pressed = await presses(page);
    await page.goto(`${origin}/en`);
    const at = async (button: string) => (await page.locator(button).boundingBox())!;
    const [quiet, go] = [await at("button.quiet"), await at("button.go")];
    held = [];
    for (const { x, y } of [quiet, quiet, go]) await page.mouse.click(x + 9, y + 9);
    await page.keyboard.press("Enter");
    await until("four presses", () => pressed.length === 4);
    const busy = { shows: ONE_MOMENT.en, says: ONE_MOMENT.en };
    expect(pressed).toEqual([{ ignored: false, ...busy }, ...Array(3).fill({ ignored: true, ...busy })]);
    // Also what the pressed button stands for
    await until("the form", () => held.length > 0);
    expect(held).toEqual(["choice=no"]);
    await page.close();
  });

  test("a button that copies does what it did, beside one that's busy", async () => {
    const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (m) => errors.push(m.text()));
    await page.goto(`${origin}/en?copies`);
    await sent(page, "button.quiet");
    await page.getByRole("link", { name: COPIES.copy }).click();
    await page.getByRole("heading", { name: "Done" }).waitFor();
    expect(await page.evaluate("navigator.clipboard.readText()")).toBe("text");
    expect(errors).toEqual([]);
    await context.close();
  });
});

describe("a button like any other", () => {
  const w = WORDS.en;
  const normal = async (page: Page) => {
    await page.locator("button.go:not([aria-disabled])").waitFor();
    expect(await page.locator("button.go").innerHTML()).toBe(w.finish);
    expect(await page.getByRole("status").allTextContents()).toEqual(["", ""]);
  };

  test("says nothing later, once it's back", async () => {
    const page = await browser.newPage();
    await stopped(page, `${origin}/en`);
    await sent(page, "button.go");
    await page.evaluate(`dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))`);
    await normal(page);
    await page.clock.runFor(9_000);
    await normal(page);
    await page.close();
  });

  test("comes back when the person stops the page", async () => {
    const page = await browser.newPage();
    const cdp = await page.context().newCDPSession(page);
    await page.goto(`${origin}/en`);
    const asked = page.waitForRequest(`${origin}/held`);
    await page.locator("button.go").click({ noWaitAfter: true });
    await asked;
    await cdp.send("Page.stopLoading");
    await normal(page);
    await page.close();
  });

  test.each([["never by itself in a browser that tells when it's stopped", false], ["after 30 seconds in one that doesn't", true]])("comes back %s", async (_, older) => {
    const page = await browser.newPage();
    if (older) await page.addInitScript({ content: `Object.defineProperty(window, "navigation", { value: undefined })` });
    await stopped(page, `${origin}/en`);
    await sent(page, "button.go");
    await page.clock.runFor(29_999);
    expect(await page.locator("button.go[aria-disabled]").count()).toBe(1);
    await page.clock.runFor(1);
    if (older) await normal(page);
    else expect(await page.locator("button.go[aria-disabled]").count()).toBe(1);
    await page.close();
  });

  test("comes back when the browser shows the page again as it was left", async () => {
    // Only the whole Chromium keeps pages, and Playwright turns that off
    const whole = await chromium.launch({ ...OFFLINE, channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] });
    try {
      const page = await whole.newPage();
      await page.addInitScript({ content: `addEventListener("pageshow", (event) => { window.kept = event.persisted; })` });
      await page.goto(`${origin}/en?keep&to=/done?keep`);
      await page.locator("button.go").click();
      await page.getByRole("heading", { name: "Done" }).waitFor();
      // Playwright's own goBack waits for a page to load, and this one doesn't
      await page.evaluate("history.back()");
      await page.waitForFunction("window.kept");
      await normal(page);
    } finally {
      await whole.close();
    }
  });
});
