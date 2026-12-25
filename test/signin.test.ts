import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { thisComputer, tryLock } from "../src/files.js";
import { Lidl } from "../src/lidl/client.js";
import { heardAddress, startHelper, stopHelper } from "../src/signin/helper.js";
import { SignIn } from "../src/signin/sign-in.js";
import { fakeLidl, later, openStore, temporaryFolder, until } from "./support/setup.js";
import { seePage } from "./support/pages.js";

const run = promisify(execFile);
const heading = (html: string) => /<h1>([^<]*)<\/h1>/.exec(html)?.[1]?.replace(/&#39;/g, "'");

async function person({ helper = true, openMs = 60_000, folder = temporaryFolder() } = {}) {
  const fake = process.env["FAKE_LIDL"] ? undefined : await fakeLidl();
  const store = openStore(folder);
  const lidl = new Lidl(store, thisComputer(folder), { gapMs: 0 });
  /** What has opened in the person's browser */
  const opened: string[] = [];
  const signIn = new SignIn(store, lidl, folder, { helper: async () => helper, open: (url) => void opened.push(url), openMs });
  later(() => signIn.close());
  let flow = "Sign in";
  const get = (url: string, headers: Record<string, string> = {}) => fetch(url, { redirect: "manual", headers: { "Accept-Language": "en", ...headers } });
  const see = async (url: string, step: string, title: string, options: Parameters<typeof seePage>[3] = {}, headers = {}) => {
    const html = await seePage(await get(url, headers), flow, step, options);
    expect(heading(html)).toBe(title);
    return html;
  };
  const send = (url: string, form: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(url, { method: "POST", body: new URLSearchParams(form), headers: { Origin: new URL(url).origin, "Accept-Language": "en", ...headers } });
  /** The addresses behind a page's links and forms */
  const link = (html: string, path: string) => new RegExp(`"(http://127\\.0\\.0\\.1:\\d+/${path}\\?t=[^"]+)"`).exec(html)?.[1] ?? "";
  /** What the helper app does */
  const lead = (address: string) => {
    mkdirSync(join(folder, "sign-in"), { recursive: true });
    writeFileSync(join(folder, "sign-in", "address"), `${address}\n`);
  };
  const atLidl = async (html: string) => (await get(link(html, "lidl"))).headers.get("location") ?? "";
  return { fake: fake!, folder, store, lidl, signIn, opened, get, see, send, link, lead, atLidl, name: (f: string) => void (flow = f) };
}
const START = "Let your assistant use Lidl Plus?";

describe("signing in with the person's own browser", () => {
  test("a question, Lidl's page, and done, without copying anything", async () => {
    const p = await person();
    const url = await p.signIn.start();
    expect(p.opened).toEqual([url]);
    const html = await p.see(url, "1 May it?", START);
    expect(html).toContain("https://www.lidl.fi/c/osallistumisehdot-lidl-plus/s10021544");
    p.lead(p.fake.signInAt(await p.atLidl(html)));
    await until("the last page", () => p.opened.length === 2);
    expect(p.store.account()?.refresh).toMatch(/^refresh-/);
    await p.see(p.opened[1]!, "2 Done", "Done. Go back to your assistant.");
    expect(await p.signIn.ended()).toBe(true);
    // Nothing of it stays: not the address, not the app, not the lock
    expect(existsSync(join(p.folder, "sign-in", "address"))).toBe(false);
    expect(p.store.note("page")).toBeUndefined();
    const lock = tryLock(join(p.folder, "sign-in.lock"));
    expect(lock).toBeDefined();
    lock?.release();
  });

  test("in Finnish for a Finnish browser", async () => {
    const p = await person();
    p.name("Finnish");
    const fi = { "Accept-Language": "fi-FI,fi;q=0.9,en;q=0.8" };
    const html = await p.see(await p.signIn.start(), "1 May it?", "Saako avustajasi käyttää Lidl Plussaa?", { words: 45 }, fi);
    await p.see(p.link(html, "by-hand"), "1 by hand", "Viimeistele käsin", { technical: true, words: 60 }, fi);
    p.lead(p.fake.signInAt(await p.atLidl(html)));
    await until("the last page", () => p.opened.length === 2);
    await p.see(p.opened[1]!, "2 Done", "Valmis. Palaa avustajasi luo.", {}, fi);
  });

  test("an address from an older try, or that a website made up, signs nobody in", async () => {
    const p = await person();
    const html = await p.see(await p.signIn.start(), "1 May it?", START);
    p.lead("com.lidlplus.app://callback?code=stolen&state=made-up");
    await until("a page about it", () => p.opened.length === 2);
    await p.see(p.opened[1]!, "2 not accepted", "Lidl didn't accept the sign-in");
    expect(p.fake.heard).toEqual([]);
    // Another try works
    const again = await p.see(p.link(await (await p.get(p.opened[1]!)).text(), "start"), "1 May it?", START);
    expect(await p.atLidl(again)).toBe(await p.atLidl(html));
    p.lead(p.fake.signInAt(await p.atLidl(again)));
    await until("the last page", () => p.opened.length === 3);
    await p.see(p.opened[2]!, "2 Done", "Done. Go back to your assistant.");
  });

  test("a code that Lidl refuses leads to another try with new secrets", async () => {
    const p = await person();
    const html = await p.see(await p.signIn.start(), "1 May it?", START);
    const before = await p.atLidl(html);
    p.lead(p.fake.signInAt(before).replace(/code=[^&]+/, "code=old"));
    await until("a page about it", () => p.opened.length === 2);
    const failed = await p.see(p.opened[1]!, "2 not accepted", "Lidl didn't accept the sign-in");
    const after = await p.atLidl(await (await p.get(p.link(failed, "start"))).text());
    for (const secret of ["state", "code_challenge"]) expect(new URL(after).searchParams.get(secret)).not.toBe(new URL(before).searchParams.get(secret));
    expect(p.store.account()).toBeUndefined();
  });

  test("during a pause because the sign-in wasn't renewed, the person can sign in again, and try again when that fails", async () => {
    const p = await person();
    p.store.signIn({ owner: "x", refresh: "old", access: null, expires: 0 });
    p.fake.instead = () => ({ status: 401 });
    await expect(p.lidl.tickets(1)).rejects.toThrow("Signing in again may help, now.");
    const html = await p.see(await p.signIn.start(), "1 May it?", START);
    p.lead(p.fake.signInAt(await p.atLidl(html)));
    await until("a page about it", () => p.opened.length === 2);
    const failed = await p.see(p.opened[1]!, "2 not accepted", "Lidl didn't accept the sign-in");
    p.fake.instead = () => undefined;
    p.lead(p.fake.signInAt(await p.atLidl(await (await p.get(p.link(failed, "start"))).text())));
    await until("the last page", () => p.opened.length === 3);
    expect(await p.signIn.ended()).toBe(true);
    expect(p.lidl.paused()).toBeUndefined();
  });

  test("a no from Lidl stops everything for a while", async () => {
    const p = await person();
    const html = await p.see(await p.signIn.start(), "1 May it?", START);
    p.fake.instead = () => ({ status: 403 });
    p.lead(p.fake.signInAt(await p.atLidl(html)));
    await until("a page about it", () => p.opened.length === 2);
    await p.see(p.opened[1]!, "2 refused", "Lidl said no for now");
    expect(p.lidl.paused()).toBeDefined();
    expect(await p.signIn.ended()).toBe(false);
  });

  test("the person can say no, and an old page says that it's old", async () => {
    const p = await person();
    const url = await p.signIn.start();
    const html = await seePage(await p.send(url, { choice: "no" }), "Sign in", "1 no");
    expect(heading(html)).toBe("OK, you weren't signed in");
    expect(await p.signIn.ended()).toBe(false);
    const next = await p.signIn.start();
    expect(next).not.toBe(url);
    await p.see(url, "1 old page", "This page has closed");
    await p.see(next, "1 May it?", START);
  });

  test.each([
    ["saying no", "OK, you weren't signed in"],
    ["signing out", "This page has closed"],
    ["deleting everything from another program", "This page has closed"],
  ])("%s while Lidl answers isn't undone by the answer", async (how, last) => {
    const p = await person();
    const url = await p.signIn.start();
    const go = p.fake.hold(/connect\/token/);
    p.lead(p.fake.signInAt(await p.atLidl(await p.see(url, "1 May it?", START))));
    await until("Lidl to be asked", () => p.fake.heard.length);
    if (how === "saying no") expect(heading(await (await p.send(url, { choice: "no" })).text())).toBe("OK, you weren't signed in");
    else if (how === "signing out") p.store.signOut();
    else openStore(p.folder).forgetAll();
    go();
    await until("the last page", () => p.opened.length === 2);
    expect(heading(await (await p.get(p.opened[1]!)).text())).toBe(last);
    expect(p.store.account()).toBeUndefined();
    if (how === "saying no") expect(await p.signIn.ended()).toBe(false);
  });

  test.each([
    ["signing out", true],
    ["signing out", false],
    ["deleting everything from another program", true],
    ["deleting everything from another program", false],
  ])("%s while the person is at Lidl isn't undone when they come back (helper app: %s)", async (how, helper) => {
    const p = await person({ helper });
    const url = await p.signIn.start();
    const byHand = p.link(await (await p.get(url)).text(), "by-hand");
    const address = p.fake.signInAt(await p.atLidl(await (await p.get(byHand)).text()));
    if (how === "signing out") p.store.signOut();
    else openStore(p.folder).forgetAll();
    if (helper) p.lead(address);
    expect(heading(await (await p.send(byHand, { address })).text())).toBe("This page has closed");
    expect(await p.signIn.ended()).toBe(false);
    expect(p.fake.heard).toEqual([]);
    expect(p.store.account()).toBeUndefined();
    // Asked again, also at once and by another assistant, there's a new page that works
    p.store.signOut();
    const next = await p.signIn.start();
    expect(next).not.toBe(url);
    expect(heading(await (await p.get(next)).text())).toBe(START);
  });

  test("signing out while the page is being made closes it too", async () => {
    const { folder, store, lidl } = await person();
    let ready = (_: boolean): void => undefined;
    let asked = false;
    const signIn = new SignIn(store, lidl, folder, {
      helper: () => {
        asked = true;
        return new Promise((resolve) => (ready = resolve));
      },
      open: () => undefined,
    });
    later(() => signIn.close());
    const starting = signIn.start().catch((err: Error) => err.message);
    await until("the helper app to be made", () => asked);
    openStore(folder).forgetAll();
    ready(false);
    expect(await starting).toBe("The person signed out while the sign-in page was opening, so it's closed. If they want to sign in, use lidl_sign_in again.");
    expect(await signIn.ended()).toBe(false);
    const again = signIn.start();
    await delay(300);
    ready(false);
    expect(heading(await (await fetch(await again, { headers: { "Accept-Language": "en" } })).text())).toBe(START);
  });

  test("another assistant can show the page while it's being made", async () => {
    const one = await person();
    let ready = (_: boolean): void => undefined;
    const slow = new SignIn(one.store, one.lidl, one.folder, { helper: () => new Promise((resolve) => (ready = resolve)), open: () => undefined });
    later(() => slow.close());
    const starting = slow.start();
    const page = one.get(await one.signIn.start());
    await delay(300);
    ready(false);
    expect(heading(await (await page).text())).toBe(START);
    await starting;
  });

  test("after signing out, another assistant opens a page of its own at once", async () => {
    const one = await person();
    const two = await person({ folder: one.folder });
    const url = await one.signIn.start();
    two.store.signOut();
    const next = await two.signIn.start();
    expect(next).not.toBe(url);
    expect(heading(await (await two.get(next)).text())).toBe(START);
  });

  test("whoever begins to wait after the sign-in was saved, but before its page is tidied up, hears that it worked", async () => {
    const one = await person();
    const two = await person({ folder: one.folder });
    const url = await one.signIn.start();
    await two.signIn.start();
    one.lead(one.fake.signInAt(await one.atLidl(await one.see(url, "1 May it?", START))));
    await until("the sign-in", () => two.store.account()?.refresh);
    expect(await two.signIn.ended()).toBe(true);
  });

  test("closing the assistant while Lidl answers keeps the sign-in, and ends soon when Lidl refuses it", async () => {
    for (const refused of [false, true]) {
      const p = await person();
      const go = p.fake.hold(/connect\/token/);
      const address = p.fake.signInAt(await p.atLidl(await p.see(await p.signIn.start(), "1 May it?", START)));
      p.lead(refused ? address.replace(/code=[^&]+/, "code=old") : address);
      await until("Lidl to be asked", () => p.fake.heard.length);
      const closed = p.signIn.close();
      go();
      await closed;
      expect(Boolean(p.store.account()?.refresh)).toBe(!refused);
      delete process.env["FAKE_LIDL"];
    }
  });

  test("one that nobody finishes ends by itself", async () => {
    const p = await person({ openMs: 300 });
    const url = await p.signIn.start();
    expect(await p.signIn.ended()).toBe(false);
    await p.see(url, "1 old page", "This page has closed");
  });

  test("two assistants show the same page", async () => {
    const one = await person();
    const two = await person({ folder: one.folder });
    const url = await one.signIn.start();
    expect(await one.signIn.start()).toBe(url);
    expect(await two.signIn.start()).toBe(url);
    expect(two.opened).toEqual([url]);
  });

  test.each([
    ["signs in there", true],
    ["says no there", false],
  ])("whoever waits for a page that another assistant has open hears when the person %s", async (_, yes) => {
    const one = await person();
    const two = await person({ folder: one.folder });
    const url = await one.signIn.start();
    await two.signIn.start();
    let ended: boolean | undefined;
    const waiting = two.signIn.ended().then((done) => (ended = done));
    await new Promise((r) => setTimeout(r, 500));
    expect(ended).toBeUndefined();
    if (yes) one.lead(one.fake.signInAt(await one.atLidl(await one.see(url, "1 May it?", START))));
    else await one.send(url, { choice: "no" });
    expect(await waiting).toBe(yes);
    expect(Boolean(two.store.account()?.refresh)).toBe(yes);
  });
});

describe("finishing by hand, where the helper app isn't possible", () => {
  test("with the address from the browser", async () => {
    const p = await person({ helper: false });
    p.name("By hand");
    const html = await p.see(await p.signIn.start(), "1 May it?", START);
    expect(html).not.toContain("Finish sign-in");
    const byHand = p.link(html, "by-hand");
    const steps = await p.see(byHand, "2 copy and paste", "Finish by hand", { technical: true, words: 60 });
    const address = p.fake.signInAt(await p.atLidl(steps));

    const wrong = await seePage(await p.send(byHand, { address: "https://accounts.lidl.com/Account/Login" }), "By hand", "2 wrong address", { technical: true, words: 75 });
    expect(wrong).toContain("That isn&#39;t it.");
    const older = await seePage(await p.send(byHand, { address: address.replace(/state=[^&]+/, "state=older") }), "By hand", "2 older address", { technical: true, words: 75 });
    expect(older).toContain("from an earlier try");
    expect(p.fake.heard).toEqual([]);

    // Pressed twice
    const both = await Promise.all([p.send(byHand, { address }), p.send(byHand, { address: ` ${address}\n` })]);
    for (const res of both) expect(heading(await seePage(res, "By hand", "3 Done"))).toBe("Done. Go back to your assistant.");
    expect(p.fake.heard.filter((h) => h.path === "/connect/token")).toHaveLength(1);
    expect(p.store.account()?.refresh).toMatch(/^refresh-/);
    expect(await p.signIn.ended()).toBe(true);
    expect(p.opened).toHaveLength(1);
  });

  test("a code that's too old", async () => {
    const p = await person({ helper: false });
    const byHand = p.link(await (await p.get(await p.signIn.start())).text(), "by-hand");
    const address = p.fake.signInAt(await p.atLidl(await (await p.get(byHand)).text())).replace(/code=[^&]+/, "code=old");
    expect(heading(await seePage(await p.send(byHand, { address }), "By hand", "3 not accepted"))).toBe("Lidl didn't accept the sign-in");
  });
});

describe("who can use the pages", () => {
  test("only someone who has the address, on this computer, from our own form", async () => {
    const p = await person({ helper: false });
    const url = await p.signIn.start();
    const { origin } = new URL(url);
    for (const path of ["/start", "/start?t=x", "/lidl", "/by-hand?t=", "//evil.example/start", "/done"]) expect(heading(await (await p.get(origin + path)).text()), path).toBe("This page has closed");
    const byHand = p.link(await (await p.get(url)).text(), "by-hand");
    const address = p.fake.signInAt(await p.atLidl(await (await p.get(byHand)).text()));
    for (const from of ["https://evil.example", "null"]) await p.send(byHand, { address }, { Origin: from });
    await p.send(url, { choice: "no" }, { Origin: "https://evil.example" });
    expect(p.store.account()).toBeUndefined();
    await p.see(url, "1 May it?", START);
    const { stdout } = await run("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "-H", "Host: evil.example", url]);
    expect(stdout).toBe("403");
    const res = await p.get(url);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const long = await p.send(byHand, { address: "x".repeat(100_000) });
    expect(long.status).toBe(413);
  });
});

// Opens an address of its own making, so no browser takes part and Lidl's scheme isn't touched
describe.runIf(process.platform === "darwin")("the helper app on a Mac", () => {
  test("writes down the address that a page leads to, and leaves nothing behind", async () => {
    // macOS finds apps only outside its temporary folders
    const folder = mkdtempSync(join(homedir(), ".lidl-fi-test-"));
    later(() => rmSync(folder, { recursive: true, force: true }));
    later(() => stopHelper(folder));
    const scheme = `lidl-fi-test-${process.pid}`;
    expect(await startHelper(folder, scheme)).toBe(true);
    const address = `${scheme}://callback?code=abc-123&scope=openid%20profile&state=x_y"z\\`;
    await run("open", ["-g", encodeURI(address).replace(/%25/g, "%")]);
    const heard = await until("the address", () => heardAddress(folder), 20_000);
    expect(heard).toContain("://callback?code=abc-123&scope=openid%20profile&state=x_y");
    expect(heardAddress(folder)).toBeUndefined();
    await stopHelper(folder);
    expect(existsSync(join(folder, "sign-in"))).toBe(false);
    await expect(run("open", ["-g", `${scheme}://callback`])).rejects.toThrow();
  });

  test("a computer without its tools goes on by hand", async () => {
    const path = process.env["PATH"];
    process.env["PATH"] = "/nowhere";
    later(() => (process.env["PATH"] = path));
    const folder = temporaryFolder();
    expect(await startHelper(folder, "lidl-fi-test-none")).toBe(false);
    expect(existsSync(join(folder, "sign-in"))).toBe(false);
  });
});
