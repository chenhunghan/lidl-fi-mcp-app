/** Cloudflare may end the server at any moment, and people close their assistant: what's lost then, and what isn't. */
import { describe, expect, test } from "vitest";
import { call } from "../support/computer.js";
import { server } from "../support/server.js";
import { until } from "../support/setup.js";

const pause = (ms: number) => new Promise<undefined>((done) => setTimeout(() => done(undefined), ms));
const RECEIPT = /^\/api\/v3\//;
const RENEWAL = (h: { form: URLSearchParams }) => h.form.get("grant_type") === "refresh_token";

async function signedIn(before?: (at: Awaited<ReturnType<typeof server>>) => void) {
  const at = await server();
  before?.(at);
  expect((await at.signIn()).status).toBe(200);
  const { access_token } = await at.connect();
  return { at, token: access_token, ask: async (name: string, args = {}) => call(await at.assistant(access_token), name, args) };
}
const receipts = (at: Awaited<ReturnType<typeof server>>) => at.lidl.asked(RECEIPT).map((h) => h.path.split("/").at(-1));

describe("renewing the sign-in at Lidl", () => {
  test("each new one is saved at once, so it's still there when the server ends right after", async () => {
    const { at, ask } = await signedIn((s) => (s.lidl.seconds = 1));
    for (let i = 0; i < 3; i++) {
      expect(await ask("lidl_offers")).toContain("Joulukinkku");
      const before = Date.now();
      await (i ? at.restart() : at.evict());
      // Nothing keeps it awake, and counted as used, once it has answered
      expect(Date.now() - before).toBeLessThan(15_000);
    }
    expect(at.lidl.renewals.length).toBeGreaterThan(3);
    expect(new Set(at.lidl.renewals).size).toBe(at.lidl.renewals.length);
  });

  test("an assistant that hangs up meanwhile doesn't lose it", async () => {
    const { at, token, ask } = await signedIn((s) => (s.lidl.seconds = 1));
    const gone = new AbortController();
    at.lidl.instead = async (h) => {
      if (!RENEWAL(h) || gone.signal.aborted) return undefined;
      gone.abort();
      return pause(1000);
    };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "lidl_offers", arguments: {} } });
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    await expect(fetch(`${at.origin}/mcp`, { method: "POST", headers, body, signal: gone.signal }).then((r) => r.text())).rejects.toThrow("abort");
    expect(await ask("lidl_offers")).toContain("Joulukinkku");
    expect(new Set(at.lidl.renewals).size).toBe(at.lidl.renewals.length);
  });

  // The one thing that can't be ruled out: Lidl has given the new one, and the server ends before it hears it
  test.each([
    ["the old one is worth nothing: it says so, and asks for nothing more", false],
    ["Lidl still takes the old one: nobody notices", true],
  ])("the server ends before Lidl's answer reaches it, and %s", async (_, lenient) => {
    const { at, ask } = await signedIn((s) => ((s.lidl.seconds = 1), (s.lidl.lenient = lenient)));
    let ended: Promise<void> | undefined;
    at.lidl.after = async (h) => {
      if (!RENEWAL(h) || ended) return undefined;
      ended = at.restart();
      // It's gone long before this
      await pause(1000);
      return "hang up";
    };
    void ask("lidl_offers").catch(() => undefined);
    await until("the server ended", () => ended !== undefined);
    await ended;
    if (lenient) return expect(await ask("lidl_offers")).toContain("Joulukinkku");
    expect(await ask("lidl_offers")).toContain("Lidl has ended the sign-in. That happens after about a month without use, or when the program was stopped while renewing it.");
    const heard = at.lidl.heard.length;
    expect(await ask("lidl_offers")).toContain("Nobody is signed in to Lidl Plus on this server.");
    expect(at.lidl.heard).toHaveLength(heard);
  });
});

describe("reading the receipts in the background", () => {
  test("goes on by itself after the server ended, and asks again only for the one that was on its way", async () => {
    const { at, ask } = await signedIn();
    let ended: Promise<void> | undefined;
    at.lidl.instead = async (h) => {
      if (!RECEIPT.test(h.path) || ended || receipts(at).length < 2) return undefined;
      ended = at.restart();
      // It's gone long before this
      await pause(1000);
      return "hang up";
    };
    void ask("lidl_receipts").catch(() => undefined);
    await until("all receipts, though nobody asks", () => new Set(receipts(at)).size === 3);
    await ended;
    const twice = receipts(at).filter((id, i, all) => all.indexOf(id) !== i);
    expect(twice).toEqual([receipts(at)[1]]);
    expect(await ask("lidl_products")).not.toContain("Incomplete");
    expect(receipts(at)).toHaveLength(4);
  });

  test("stops when Lidl says no, also after the server was started again, and answers from what's there", async () => {
    const { at, ask } = await signedIn();
    at.lidl.instead = (h) => (RECEIPT.test(h.path) && receipts(at).length >= 2 ? { status: 403 } : undefined);
    await ask("lidl_receipts");
    await until("Lidl's no", () => receipts(at).length === 2);
    await pause(500);
    const heard = at.lidl.heard.length;
    expect(await ask("lidl_products")).toMatch(/Not up to date\. Lidl refused this program's requests, so it leaves Lidl alone until/);
    await at.restart();
    expect(await ask("lidl_products")).toMatch(/Not up to date\. Lidl refused/);
    // Longer than it waits between two receipts
    await pause(5000);
    expect(at.lidl.heard).toHaveLength(heard);
  });
});

test.each([
  ["hangs up", "hang up"],
  ["says that it went to the wrong place", { status: 421 }],
  ["says that it took too long", { status: 408 }],
] as const)("a coupon change is sent once when Lidl %s", async (_, reply) => {
  const { at, ask } = await signedIn();
  await ask("lidl_coupons");
  at.lidl.instead = (h) => (h.path.endsWith("/activation") ? reply : undefined);
  await ask("lidl_set_coupon", { coupon: 1, active: true });
  await ask("lidl_set_coupon", { coupon: 2, active: false });
  await pause(500);
  expect(at.lidl.asked(/activation$/).map((h) => h.method)).toEqual(["POST", "DELETE"]);
});
