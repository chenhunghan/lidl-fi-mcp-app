/** The pages of someone's own server, as fetched: what they say, and whom they keep out. */
import { describe, expect, test } from "vitest";
import { WORDS as SIGN_IN } from "../../src/signin/pages.js";
import { Keys } from "../../src/worker/keys.js";
import { WORDS } from "../../src/worker/words.js";
import { CLAUDE, field, heading, PIN, server } from "../support/server.js";
import { seePage } from "../support/pages.js";
import { until } from "../support/setup.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/161.0.0.0";
type Server = Awaited<ReturnType<typeof server>>;
const signedIn = async (at: Server) => /Signed in/.test(await (await at.get("/settings")).text());
const plain = (html: string) => html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>|<[^>]+>/g, " ");

describe.each(["en", "fi"] as const)("every page, in %s", (language) => {
  const [w, s] = [WORDS[language], SIGN_IN[language]];
  const headers = { "Accept-Language": language === "fi" ? "fi-FI,en;q=0.5" : "en-GB" };
  const other = language === "fi" ? /\b(the|your|you|and|sign|this)\b/i : /[äö]/i;
  /** Sees one page: its heading, and everything pages.ts asks of all of them */
  const see = async (res: Response | Promise<Response>, title: string, options: Parameters<typeof seePage>[3] = {}, status = 200) => {
    const html = await seePage(await res, `Server ${language}`, title, options);
    expect({ title: heading(html), status: (await res).status }).toEqual({ title, status });
    expect((await res).headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    // Other apps' own buttons and names stay in English
    expect(other.exec(plain(html.replace(/<b>[\s\S]*?<\/b>|<p class="say">[\s\S]*?<\/p>/g, "")))?.[0]).toBeUndefined();
    return html;
  };

  test("connecting an assistant", async () => {
    const at = await server();
    const get = (path: string) => at.get(path, { headers });
    await see(get("/?for=claude"), w.copyAddress);
    await at.signIn();
    await see(get("/"), w.which);
    for (const [key, name] of [["claude", "Claude"], ["chatgpt", "ChatGPT"]] as const) {
      expect(await see(get(`/?for=${key}`), w.copyAddress)).toContain(`data-copy="${at.origin}/mcp"`);
      await see(get(`/?for=${key}&then=add`), w.addIn(name));
    }
    await see(get("/?for=muse"), w.copyMessage);
    await see(get("/?for=muse&then=add"), w.pasteIn("Muse"));
    await see(get("/?for=other"), w.copyAddress);
    await see(get("/?for=other&then=add"), w.pasteIn(undefined));
    await see(get("/?for=constructor"), w.which);

    await see(get((await at.asking()).page), w.letUse("Claude"));
    await see(get((await at.asking("https://unknown.example/back", "Lidl <b>Official</b>")).page), w.letUse("unknown.example"), { words: 50 });
    const own = await see(get((await at.asking("http://127.0.0.1:4000/back", "My app")).page), w.letUse(w.appHere));
    await see(at.send("/authorize", { id: field(own, "id"), pin: "wrong" }, headers), w.letUse(w.appHere), { words: 50 }, 400);
    const done = await see(at.send("/authorize", { id: field(own, "id"), pin: PIN }, headers), w.connected);
    expect(done).toContain(`http-equiv="refresh" content="0;url=http://127.0.0.1:4000/back?code=`);
    await see(at.send("/authorize", { id: field(own, "id"), pin: PIN }, headers), w.tooOld, {}, 400);
    await see(get("/no"), w.notConnected);
    await see(get("/authorize?client_id=none"), w.incomplete, {}, 400);
  });

  test("the settings", async () => {
    const at = await server({ bindings: { UPDATES_OFF: "someone/their-copy#main" } });
    const get = (path: string) => at.get(path, { headers });
    const send = (path: string, form: Record<string, string>) => at.send(path, form, headers);
    await see(get("/settings"), w.enterPin);
    await see(send("/settings", { pin: "0000", to: "/settings" }), w.enterPin, {}, 400);
    await at.open();
    await see(get("/settings"), w.settings);
    await see(get("/settings?show=assistants"), w.nobodyCan);
    await at.connect(CLAUDE);
    await at.connect("https://unknown.example/back", "Something");
    const all = await see(get("/settings?show=assistants"), w.whoCan);
    const idOf = (name: string) => new RegExp(`show=assistants&#38;app=([^"]+)"><span>${name}<`).exec(all)?.[1] ?? "";
    const [claude, unknown] = [idOf("Claude"), idOf("Something")];
    await see(get(`/settings?show=assistants&app=${claude}`), w.disconnectWho("Claude"));
    expect(await see(get(`/settings?show=assistants&app=${unknown}`), w.disconnectWho("Something"))).toContain("unknown.example");
    await see(send("/settings", { action: "disconnect", app: claude }), w.disconnected("Claude"));
    const updates = await see(get("/settings?show=updates"), w.updatesTitle);
    const github = new URL(/href="(https:\/\/github\.com\/[^"]+)"/.exec(updates)![1]!.replaceAll("&#38;", "&"));
    expect(github.pathname).toBe("/someone/their-copy/new/main");
    expect(github.searchParams.get("filename")).toBe(".github/workflows/update-lidl-fi-mcp-app.yml");
    await see(send("/settings", { action: "close" }), w.settingsClosed);
    await see(get("/settings"), w.enterPin);
  });

  test("signing in at Lidl, and out", async () => {
    const at = await server();
    const get = (path: string, agent?: string) => at.get(path, { headers: { ...headers, ...(agent && { "User-Agent": agent }) } });
    const send = (path: string, form: Record<string, string>, agent?: string) => at.send(path, form, { ...headers, ...(agent && { "User-Agent": agent }) });
    // The address that's typed on a computer is the plain one, and there's no other way to go yet
    const phone = await see(get("/lidl", IPHONE), w.computerFirst);
    expect(phone).toContain(`<p class="say">${at.origin}</p>`);
    expect(phone).not.toContain("<a ");
    await see(get("/lidl"), w.enterPin);
    await send("/settings", { pin: PIN, to: "/lidl" });
    await see(get("/lidl?show=mac"), w.noneOpen, {}, 409);
    const first = await see(get("/lidl"), w.mayIt);
    // Lidl's rule, for whoever asks
    expect(first).toContain("https://www.lidl.fi/c/osallistumisehdot-lidl-plus/s10021544");
    expect(first).toContain("Cloudflare");
    await see(send("/lidl", { action: "stop" }), s.stopped);

    expect((await send("/lidl", { action: "start" })).headers.get("Location")).toBe(`${at.origin}/lidl?show=mac`);
    expect(await see(get("/lidl?show=mac"), w.macTitle, { words: 45 })).toContain(`data-copy="curl -fsS ${at.origin}/mac | sh"`);
    await see(get("/lidl?show=ready"), w.signInTitle);
    // Nothing here runs a line in Terminal on Windows
    expect((await send("/lidl", { action: "start" }, WINDOWS)).headers.get("Location")).toBe(`${at.origin}/lidl?show=hand`);
    await see(get("/lidl?show=hand", WINDOWS), s.handTitle, { technical: true, words: 60 });
    await see(send("/lidl/back", { address: "https://www.lidl.fi" }), s.handTitle, { technical: true, words: 70 }, 400);
    await see(send("/lidl/back", { address: "com.lidlplus.app://callback?code=1&state=other" }), s.handTitle, { technical: true, words: 70 }, 400);
    const to = (await get("/lidl/go")).headers.get("Location")!;
    const address = at.lidl.signInAt(to);
    const done = await see(send("/lidl/back", { address }), w.done);
    expect(done).toContain(w.doneNext);
    expect(done).toContain(`<a class="go" href="/">${w.connectOne}</a>`);
    // With an assistant that's connected, that's where the person came from
    await at.connect();
    expect(await see(send("/lidl/back", { address }), w.done)).toContain(w.doneMore);

    await see(get("/lidl"), w.yourSignIn);
    await see(get("/lidl", IPHONE), w.yourSignIn);
    // Now the plain address would show the assistants
    for (const path of ["/lidl?show=start", "/lidl/go"]) expect(await see(get(path, IPHONE), w.computerFirst)).toContain(`<p class="say">${at.origin}/lidl</p>`);
    await see(get("/lidl?show=start"), w.mayIt);
    await see(get("/lidl?show=sign-out"), w.signOutTitle);
    await see(send("/lidl", { action: "sign-out" }), w.signedOut);
    await see(get("/lidl"), w.yourReceipts);
    await see(get("/lidl?show=delete"), w.deleteTitle);
    expect(await see(send("/lidl", { action: "sign-out" }), w.signedOut)).toContain(w.receiptsStay);
    await see(send("/lidl", { action: "delete" }), w.deleted);
    // From a page that was still open
    expect(await see(send("/lidl", { action: "sign-out" }), w.signedOut)).not.toContain(w.receiptsStay);
    await see(get("/lidl"), w.mayIt);

    at.lidl.instead = () => ({ status: 503 });
    await send("/lidl", { action: "start" });
    await see(get(`/lidl/back?${at.lidl.signInAt((await get("/lidl/go")).headers.get("Location")!).split("?")[1]}`), s.failed, {}, 400);
    at.lidl.instead = () => ({ status: 403 });
    await send("/lidl", { action: "start" });
    await see(get(`/lidl/back?${at.lidl.signInAt((await get("/lidl/go")).headers.get("Location")!).split("?")[1]}`), s.refused, {}, 503);
    const heard = at.lidl.heard.length;
    await see(send("/lidl", { action: "start" }), s.refused, {}, 503);
    expect(at.lidl.heard).toHaveLength(heard);
  });

  test("a server that isn't ready says what to do", async () => {
    const no = await server({ bindings: { OWNER_PIN: "" } });
    await see(no.get("/", { headers }), w.pinFirst, { technical: true }, 503);
    await see(no.send("/settings", { pin: "", to: "/settings" }, headers), w.enterPin, {}, 400);
    const short = await server({ bindings: { OWNER_PIN: "123", TOKEN_ENCRYPTION_KEY: "short" } });
    await see(short.get("/", { headers }), w.pinTooShort, { technical: true }, 503);
    const key = await server({ bindings: { TOKEN_ENCRYPTION_KEY: "short" } });
    await see(key.get("/", { headers }), w.keyTooShort, { technical: true }, 503);
  });
});

describe("the plain address", () => {
  const where = async (at: Server, path = "/", agent?: string) => {
    const res = await at.get(path, agent ? { headers: { "User-Agent": agent } } : {});
    return res.headers.get("Location") ?? heading(await res.text());
  };

  test("leads to the sign-in until someone has signed in, then to the assistants", async () => {
    const at = await server();
    for (const agent of [undefined, IPHONE]) expect(await where(at, "/", agent)).toBe(`${at.origin}/lidl`);
    expect([await where(at, "/lidl"), await where(at, "/lidl", IPHONE)]).toEqual(["Enter your PIN", "Do this on a computer"]);
    // Whoever is adding an assistant already goes on with that
    expect([await where(at, "/?for=claude"), await where(at, "/?for=claude&then=add"), await where(at, "/?for=other")]).toEqual(["Copy your address", "Add it in Claude", "Copy your address"]);
    await at.signIn();
    for (const agent of [undefined, IPHONE]) expect(await where(at, "/", agent)).toBe("Which assistant do you use?");
    await at.send("/lidl", { action: "delete" });
    expect(await where(at)).toBe(`${at.origin}/lidl`);
  });

  test("shows strangers the same page whether the owner is signed in or out", async () => {
    const at = await server();
    await at.signIn();
    const asStranger = async () => (await fetch(at.origin)).text();
    const before = await asStranger();
    expect(heading(before)).toBe("Which assistant do you use?");
    await at.send("/lidl", { action: "sign-out" });
    expect(await signedIn(at)).toBe(false);
    expect(await asStranger()).toBe(before);
  });
});

describe("the sign-in at Lidl is only the owner's", () => {
  const start = async (at: Server) => {
    await at.send("/settings", { pin: PIN, to: "/lidl" });
    await at.send("/lidl", { action: "start" });
    return (await at.get("/lidl/go")).headers.get("Location")!;
  };
  const back = (address: string) => `/lidl/back?${address.split("?")[1]}`;

  test("without the PIN there's nothing to start, to open or to finish", async () => {
    const at = await server();
    const address = at.lidl.signInAt(await start(at));
    at.cookies.clear();
    for (const res of [at.get("/lidl"), at.get("/lidl/go"), at.get(back(address)), at.send("/lidl", { action: "start" }), at.send("/lidl/back", { address }), at.send("/lidl", { action: "delete" })]) {
      expect(heading(await (await res).text())).toBe("Enter your PIN");
    }
    expect(at.lidl.heard).toEqual([]);
    // The owner's own browser, whose settings have closed: the PIN, and it goes on where it was
    const html = await (await at.get(back(address))).text();
    const res = await at.send("/settings", { pin: PIN, to: field(html, "to").replaceAll("&#38;", "&") });
    expect(res.headers.get("Location")).toBe(back(address));
    expect(heading(await (await at.get(back(address))).text())).toBe("Done, you're signed in");
  });

  test("another person's sign-in isn't taken, and doesn't spoil the one that's open", async () => {
    const [at, theirs] = [await server(), await server()];
    // Someone gets the address for their own Lidl account, and leads the owner's browser to it
    const foreign = theirs.lidl.signInAt(await start(theirs));
    await at.open();
    expect(heading(await (await at.get(back(foreign))).text())).toBe("This sign-in has ended");
    const mine = at.lidl.signInAt(await start(at));
    expect(heading(await (await at.get(back(foreign))).text())).toBe("This sign-in has ended");
    expect(at.lidl.heard).toEqual([]);
    expect(await signedIn(at)).toBe(false);
    expect(heading(await (await at.get(back(mine))).text())).toBe("Done, you're signed in");
  });

  test("other sites can't press the buttons", async () => {
    const at = await server();
    await at.signIn();
    const theirs: Record<string, string>[] = [{ Origin: "https://evil.example" }, { Origin: "null" }, { Origin: "https://evil.example", "Sec-Fetch-Site": "same-origin" }];
    for (const headers of theirs) {
      for (const form of [{ action: "delete" }, { action: "sign-out" }, { action: "start" }]) expect((await at.send("/lidl", form, headers)).status).toBe(403);
      expect((await at.send("/settings", { action: "close" }, headers)).status).toBe(403);
      expect((await at.send("/settings", { pin: PIN, to: "/settings" }, headers)).status).toBe(403);
    }
    expect(await signedIn(at)).toBe(true);
    // And the cookie isn't theirs to use: never sent along, never read by a script
    const cookie = (await at.open()).headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/^__Host-settings=.+; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=900$/);
  });

  test("an address that comes twice is used once", async () => {
    const at = await server();
    const address = at.lidl.signInAt(await start(at));
    const pages = await Promise.all([at.get(back(address)), at.send("/lidl/back", { address }), at.get(back(address))]);
    for (const p of [...pages, await at.get(back(address))]) expect(heading(await p.text())).toBe("Done, you're signed in");
    expect(at.lidl.heard.map((h) => h.path)).toEqual(["/connect/token"]);
  });

  test("an address that failed isn't sent again, not even after the server was started again", async () => {
    const at = await server();
    const address = at.lidl.signInAt(await start(at));
    let answer = () => {};
    at.lidl.instead = () => new Promise((done) => (answer = () => done({ status: 503 })));
    const first = at.get(back(address)).catch(() => undefined);
    await until("Lidl to be asked", () => at.lidl.heard.length === 1);
    await at.restart();
    at.lidl.instead = () => undefined;
    expect(heading(await (await at.get(back(address))).text())).toBe("Lidl didn't accept the sign-in");
    expect(at.lidl.heard).toHaveLength(1);
    answer();
    await first;
  });

  test("saying no, signing out or deleting while Lidl answers isn't undone by the answer", async () => {
    for (const action of ["stop", "sign-out", "delete"]) {
      const at = await server();
      const address = at.lidl.signInAt(await start(at));
      at.lidl.after = async () => void (await at.send("/lidl", { action }));
      expect(heading(await (await at.get(back(address))).text())).toBe("Lidl didn't accept the sign-in");
      expect(await signedIn(at)).toBe(false);
    }
  });

  test("a new one that fails leaves the old one as it was", async () => {
    const at = await server();
    await at.signIn();
    const address = at.lidl.signInAt(await start(at));
    at.lidl.instead = (h) => (h.form.get("grant_type") === "authorization_code" ? { status: 400, body: '{"error":"invalid_grant"}' } : undefined);
    expect(heading(await (await at.get(back(address))).text())).toBe("Lidl didn't accept the sign-in");
    expect(await signedIn(at)).toBe(true);
  });

  test("a second press on the first button doesn't spoil the first", async () => {
    const at = await server();
    const address = at.lidl.signInAt(await start(at));
    await at.send("/lidl", { action: "start" });
    expect(heading(await (await at.get(back(address))).text())).toBe("Done, you're signed in");
  });
});

describe("the PIN", () => {
  test("five wrong ones close the door for 15 minutes, for that address and not for others", async () => {
    const at = await server();
    const error = async (pin: string) => /role="alert">([^<]+)/.exec(await (await at.send("/settings", { pin, to: "/settings" })).text())?.[1];
    for (let i = 0; i < 4; i++) expect(await error("0000")).toContain("isn&#39;t right");
    expect(await error("0000")).toContain("in 15 minutes");
    expect(await error(PIN)).toContain("in 15 minutes");
    expect((await at.send("/settings", { pin: PIN, to: "/settings" }, { "CF-Connecting-IP": "192.0.2.1" })).status).toBe(303);
    // The same for connecting an assistant
    const html = await (await at.get((await at.asking()).page)).text();
    expect((await at.send("/authorize", { id: field(html, "id"), pin: PIN })).status).toBe(400);
  });

  test("the settings close by themselves after 15 minutes, also for a browser that keeps the cookie", async () => {
    const key = "k".repeat(40);
    const at = await server({ bindings: { TOKEN_ENCRYPTION_KEY: key } });
    const keys = new Keys(key);
    const title = async (until: number) => {
      at.cookies.set("__Host-settings", keys.sign("settings", { round: 0, pin: keys.fingerprint(PIN), until }));
      return heading(await (await at.get("/settings")).text());
    };
    expect([await title(Date.now() + 60_000), await title(Date.now() - 1)]).toEqual([WORDS.en.settings, WORDS.en.enterPin]);
  });

  test("a new PIN closes settings that were open with the old one", async () => {
    const at = await server();
    await at.open();
    expect(heading(await (await at.get("/settings")).text())).toBe("Settings");
    const same = await server({ bindings: { OWNER_PIN: "1357" }, folder: at.folder });
    for (const [name, value] of at.cookies) same.cookies.set(name, value);
    expect(heading(await (await same.get("/settings")).text())).toBe("Enter your PIN");
  });

  test("closing the settings closes them in every browser", async () => {
    const at = await server();
    await at.open();
    const elsewhere = new Map(at.cookies);
    await at.send("/settings", { action: "close" });
    for (const [name, value] of elsewhere) at.cookies.set(name, value);
    expect(heading(await (await at.get("/settings")).text())).toBe("Enter your PIN");
  });

  test("leads only to a page of this server", async () => {
    const at = await server();
    for (const to of ["https://evil.example/", "//evil.example/lidl", "/lidl/../x", "/lidl\\@evil.example", "/settings\r\nX: 1", "/lidl/go"]) {
      expect((await at.send("/settings", { pin: PIN, to })).headers.get("Location")).toBe("/settings");
    }
    expect((await at.send("/settings", { pin: PIN, to: "/lidl?show=start" })).headers.get("Location")).toBe("/lidl?show=start");
  });
});
