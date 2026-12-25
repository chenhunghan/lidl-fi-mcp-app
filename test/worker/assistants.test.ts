/** What assistants meet: OAuth, the tools, and the same answers as from a person's own computer. */
import { describe, expect, test } from "vitest";
import { MOST_BYTES } from "../../src/lidl/send.js";
import { call, computer } from "../support/computer.js";
import { CLAUDE, field, heading, PIN, server } from "../support/server.js";
import { onDisk, until } from "../support/setup.js";

const mcp = (origin: string, headers: Record<string, string> = {}) =>
  fetch(`${origin}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });

describe("connecting", () => {
  test("nobody gets in without a token, and everyone hears where to get one", async () => {
    const at = await server();
    const res = await mcp(at.origin, { "X-Connected": "made-up" });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain("resource_metadata");
    const metadata = (await (await fetch(`${at.origin}/.well-known/oauth-authorization-server`)).json()) as { registration_endpoint: string };
    expect(metadata.registration_endpoint).toBe(`${at.origin}/register`);
    expect((await at.get("/nothing")).status).toBe(404);
    expect(await (await at.get("/muse.md")).text()).toContain(`${at.origin}/mcp`);
  });

  test("another browser can't allow what this one was asked, and a second press connects nothing more", async () => {
    const at = await server();
    const app = await at.asking();
    const id = field(await (await at.get(app.page)).text(), "id");
    const cookies = new Map(at.cookies);
    at.cookies.clear();
    expect((await at.send("/authorize", { id, pin: PIN })).status).toBe(400);
    for (const [name, value] of cookies) at.cookies.set(name, value);
    const answers = await Promise.all([1, 2].map(async () => (await at.get("/authorize", { method: "POST", body: new URLSearchParams({ id, pin: PIN }), headers: { Cookie: [...cookies].map((c) => c.join("=")).join("; ") } })).status));
    expect(answers.sort()).toEqual([200, 409]);
    await at.open();
    expect([...(await (await at.get("/settings?show=assistants")).text()).matchAll(/class="pick"/g)]).toHaveLength(1);
  });

  test("a disconnected assistant is out at once, also with tokens it still has", async () => {
    const at = await server();
    await at.signIn();
    const app = await at.connect();
    expect((await mcp(at.origin, { Authorization: `Bearer ${app.access_token}` })).status).toBe(200);
    await at.open();
    const id = /app=([^"]+)"/.exec(await (await at.get("/settings?show=assistants")).text())![1]!;
    await at.send("/settings", { action: "disconnect", app: id });
    expect((await mcp(at.origin, { Authorization: `Bearer ${app.access_token}` })).status).toBe(401);
    expect((await app.renew(app.refresh_token)).ok).toBe(false);
  });

  test("a renewal that brings a disconnected assistant back in the OAuth library's storage doesn't let it in", async () => {
    const at = await server();
    const [gone, other] = [await at.connect(), await at.connect()];
    // Only what the object remembers, as if the library's own deletion had been overwritten
    const namespace = await at.mf.getDurableObjectNamespace("LIDL");
    const object = namespace.get(namespace.idFromName("owner")) as unknown as { disconnect(grant: string): Promise<void> };
    await object.disconnect(gone.access_token.split(":")[1]!);
    const status = async (app: typeof gone) => [(await mcp(at.origin, { Authorization: `Bearer ${app.access_token}`, "X-Connected": "another" })).status, (await app.renew(app.refresh_token)).status];
    expect([await status(gone), await status(other)]).toEqual([[401, 400], [200, 200]]);
  });

  test("behind the sign-in, the object gets every Mcp- header, but no token and no cookie", async () => {
    const at = await server({ tells: true });
    const { access_token } = await at.connect();
    const res = await mcp(at.origin, { Authorization: `Bearer ${access_token}`, Cookie: "a=b", "X-Connected": "made-up", "X-Other": "1", "Last-Event-ID": "1", "MCP-Protocol-Version": "2025-11-25", "Mcp-Method": "tools/list", "Mcp-Not-Yet-Known": "1" });
    expect(res.status).toBe(200);
    const got = JSON.parse(res.headers.get("X-Got")!) as Record<string, string>;
    for (const name of ["authorization", "cookie"]) expect(got).not.toHaveProperty(name);
    expect(got).toEqual({ accept: "application/json, text/event-stream", "content-type": "application/json", "content-length": expect.any(String), "last-event-id": "1", "mcp-protocol-version": "2025-11-25", "mcp-method": "tools/list", "mcp-not-yet-known": "1", "x-connected": access_token.split(":")[1] });
  });

  test("few apps can register, and errors lead only to addresses that are known", async () => {
    const at = await server();
    for (let i = 0; i < 5; i++) await at.register();
    await expect(at.register()).rejects.toThrow("429");
    const odd = await at.get("/authorize?client_id=none&redirect_uri=https://evil.example/&response_type=code");
    expect([odd.status, odd.headers.get("Location")]).toEqual([400, null]);
  });

  test("plain HTTP is moved to HTTPS, except on the developer's own computer", async () => {
    const at = await server();
    const res = await at.mf.dispatchFetch("http://lidl.example.workers.dev/settings?a=1", { redirect: "manual" });
    expect([res.status, res.headers.get("Location")]).toEqual([308, "https://lidl.example.workers.dev/settings?a=1"]);
    // The address goes into a script
    expect((await at.mf.dispatchFetch("https://a_b.example/mac")).status).toBe(404);
  });
});

/** Every tool with what matters about its arguments. A name in the place of a number is looked up in the answer before. */
const QUESTIONS: [name: string, args?: Record<string, unknown>][] = [
  ["lidl_receipts"],
  ["lidl_receipts", { from: "2025-12-18", limit: 1 }],
  ["lidl_receipt"],
  ["lidl_receipt", { receipt: 1, limit: 2 }],
  ["lidl_receipt", { receipt: 99 }],
  ["lidl_spending", { from: "2025-01-01", to: "2025-12-31" }],
  ["lidl_products"],
  ["lidl_products", { search: "maito", sort: "spent" }],
  ["lidl_price_history", { product: "kahvi" }],
  ["lidl_coupon_history"],
  ["lidl_coupons"],
  ["lidl_coupons", { coupon: 1 }],
  ["lidl_coupons", { coupon: 9 }],
  ["lidl_set_coupon", { coupon: 1, active: true }],
  ["lidl_set_coupon", { coupon: 1, active: true }],
  ["lidl_set_coupon", { coupon: 2, active: false }],
  ["lidl_offers"],
  ["lidl_offers", { search: "kinkku" }],
  ["lidl_receipts", { from: "yesterday" }],
];

test("assistants are told to be proactive, and nothing keeps them from routines", async () => {
  const at = await server();
  const client = await at.assistant();
  const guide = await (await at.get("/muse.md")).text();
  for (const text of [client.getInstructions() ?? "", guide]) {
    expect(text).toMatch(/be proactive/i);
    expect(text).toMatch(/tools that only read on your own initiative, without asking first/i);
    expect(text).toMatch(/offer (them )?a routine/i);
    expect(text).toContain("Once a day is enough");
  }
  const tools = (await client.listTools()).tools.map((t) => t.description).join("\n");
  for (const text of [client.getInstructions() ?? "", guide, tools]) expect(text).not.toMatch(/just asked|never in a|only when (the|they|someone)|when they ask for/i);
  // Suggesting is free, changing isn't
  for (const text of [guide, tools]) expect(text).toMatch(/only with the (user|person)'s wish/);
});

describe("the same as on a person's own computer", () => {
  test("all tools, with the same answers", async () => {
    const [here, there] = [await computer(), await server()];
    // Everyone who asks the imitated Lidl gets the same access tokens, so the sign-in differs in nothing else
    await there.signIn();
    const [mine, theirs] = [await here.assistant(), await there.assistant()];
    expect(theirs.getInstructions()).toBe(mine.getInstructions());
    const tools = async (client: typeof mine) => (await client.listTools()).tools.map((t) => ({ ...t, description: t.description?.replace(/Opens a page in the browser on this computer, where the person signs in to Lidl themselves\.|Gives the address of a page .+ once\./, "PAGE").replace(/on this (computer|server)/, "HERE") }));
    expect(await tools(theirs)).toEqual(await tools(mine));
    expect(new Set(QUESTIONS.map(([name]) => name))).toEqual(new Set((await mine.listTools()).tools.map((t) => t.name).filter((n) => !n.startsWith("lidl_sign"))));

    // What was on the receipts must be there first: how far it is depends on how fast each computer is
    await Promise.all([call(mine, "lidl_products"), call(theirs, "lidl_products")]);
    for (const [name, args] of QUESTIONS) {
      const [a, b] = await Promise.all([mine.callTool({ name, arguments: args ?? {} }), theirs.callTool({ name, arguments: args ?? {} })]);
      expect({ name, args, ...b }).toEqual({ name, args, ...a });
    }
    // And they asked Lidl for the same, with the same words
    const asked = (lidl: typeof there.lidl) => lidl.asked().map((h) => `${h.method} ${h.host}${h.path} ${["app", "app-version", "accept-language", "store-id", "user-agent", "accept"].map((n) => h.headers[n] ?? "-").join(" ")}`).sort();
    expect(asked(there.lidl)).toEqual(asked(here.lidl));

    // Signing out says where it was, and the receipts stay readable
    const out = async (client: typeof mine) => (await call(client, "lidl_sign_out")).replace(/on this (computer|server)/, "HERE");
    expect(await out(theirs)).toBe(await out(mine));
    expect(await call(theirs, "lidl_receipts")).toBe(await call(mine, "lidl_receipts"));
    expect(await call(theirs, "lidl_sign_out", { delete_saved: true })).toBe("Nobody was signed in. The saved receipts and coupons are deleted.");
    expect(await call(theirs, "lidl_receipts")).toBe("Nobody is signed in to Lidl Plus on this server. If the person wants to sign in, use lidl_sign_in.");
  });

  test("with the newest protocol, and with the one that most assistants still speak", async () => {
    const [here, there] = [await computer(), await server()];
    await there.signIn();
    for (const [mode, version] of [["auto", "2026-07-28"], ["legacy", "2025-11-25"]] as const) {
      for (const client of [await here.assistant({ versionNegotiation: { mode } }), await there.assistant(undefined, { versionNegotiation: { mode } })]) {
        expect(client.getNegotiatedProtocolVersion()).toBe(version);
        expect(await call(client, "lidl_receipts")).toContain("#3 ");
      }
    }
  });

  test("signing in: an address for a computer, and no way around the PIN", async () => {
    const at = await server();
    const client = await at.assistant();
    expect(await call(client, "lidl_receipts")).toContain("use lidl_sign_in");
    const said = await call(client, "lidl_sign_in");
    expect(said).toContain(`on a computer, not on a phone: ${at.origin}\n`);
    at.cookies.clear();
    expect(heading(await (await fetch(at.origin)).text())).toBe("Enter your PIN");
    expect(at.lidl.heard).toEqual([]);
    // Signed out later, the plain address shows the assistants
    await at.signIn();
    await call(client, "lidl_sign_out");
    expect(await call(client, "lidl_sign_in")).toContain(`on a computer, not on a phone: ${at.origin}/lidl\n`);
  });

  test("when Lidl doesn't renew the sign-in, the person can sign in again at once, and the answers come again", async () => {
    const at = await server();
    await at.signIn();
    const client = await at.assistant(await at.connect(CLAUDE).then((c) => c.access_token));
    at.lidl.instead = () => ({ status: 401 });
    expect(await call(client, "lidl_coupons")).toContain("Signing in again may help, now.");
    at.lidl.instead = () => undefined;
    expect(await call(client, "lidl_coupons")).toContain("leaves Lidl alone until");
    expect(await call(client, "lidl_sign_in")).toContain(`${at.origin}/lidl\n`);
    expect((await at.signIn()).status).toBeLessThan(400);
    expect(await call(client, "lidl_coupons")).toContain("Kahvit");
  });

  test("a coupon whose change Lidl didn't answer isn't changed again", async () => {
    const at = await server();
    await at.signIn();
    const client = await at.assistant(await at.connect(CLAUDE).then((c) => c.access_token));
    await call(client, "lidl_coupons");
    at.lidl.after = (h) => (h.method === "POST" && h.path.endsWith("/activation") ? "hang up" : undefined);
    at.lidl.instead = (h) => (h.path === "/app/api/v4/promotionslist" && at.lidl.asked(/activation/).length ? { status: 503 } : undefined);
    expect(await call(client, "lidl_set_coupon", { coupon: 1, active: true })).toContain("Nobody knows whether #1 Kahvit was changed: Lidl didn't answer");
    await until("a moment for anything that would be sent again", () => new Promise((done) => setTimeout(() => done(true), 1500)));
    expect(at.lidl.asked(/activation/)).toHaveLength(1);
  });
});

test("writes nothing to a log, and no token or PIN to the storage as it is", async () => {
  const at = await server();
  await at.signIn();
  const { access_token } = await at.connect();
  const client = await at.assistant(access_token);
  await call(client, "lidl_products");
  const tokens = [...at.lidl.refresh, ...at.lidl.access];
  // What usually makes programs write to a log: a wrong token, a wrong PIN, wrong questions, and answers that nobody understands
  await mcp(at.origin, { Authorization: "Bearer wrong" });
  await fetch(`${at.origin}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "a:b:c" }) });
  await fetch(`${at.origin}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{" });
  await at.send("/settings", { pin: "0000", to: "/settings" });
  await call(client, "lidl_receipt", { receipt: 99 });
  at.lidl.instead = () => ({ status: 200, body: "<html>" });
  await call(client, "lidl_coupons");
  expect(at.logs).toEqual([]);

  await at.mf.dispose();
  const saved = onDisk(at.folder);
  expect(saved).toContain("Banaani");
  expect(tokens.length).toBeGreaterThan(1);
  for (const secret of [...tokens, access_token, `"${PIN}"`]) expect(saved).not.toContain(secret);
});

test("an answer that leads elsewhere isn't followed, and an endless one isn't read to its end", async () => {
  const at = await server();
  await at.signIn();
  const client = await at.assistant((await at.connect()).access_token);
  at.lidl.instead = (h) => (h.path.endsWith("/offers") ? { status: 302, headers: { Location: "https://elsewhere.example/offers" } } : undefined);
  expect(await call(client, "lidl_offers")).toContain("status 302");
  at.lidl.instead = (h) => (h.path.endsWith("/offers") ? { body: `{"offers":[],"x":"${"x".repeat(MOST_BYTES)}"}` } : undefined);
  expect(await call(client, "lidl_offers")).toContain("Lidl didn't answer");
  expect(at.lidl.heard.map((h) => h.host)).not.toContain("elsewhere.example");
});
