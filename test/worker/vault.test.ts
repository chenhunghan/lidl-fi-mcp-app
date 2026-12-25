/** What keeps others out, with a clock of the test's own. In Node.js, where the same SQLite and crypto are. */
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test, vi } from "vitest";
import type { Database } from "../../src/database.js";
import type { Lidl } from "../../src/lidl/client.js";
import { type Env, keysOf, mine } from "../../src/worker/env.js";
import { Keys, same } from "../../src/worker/keys.js";
import { LIMITS, Vault } from "../../src/worker/vault.js";
import { network, ours } from "../../src/worker/view.js";
import { OPEN_MS, WayIn } from "../../src/worker/way-in.js";
import { later, openStore, temporaryFolder } from "../support/setup.js";

const KEYS = new Keys("k".repeat(32));
const HOUR = 3_600_000;

function vault(pin: string | undefined = "2468") {
  const sqlite = new DatabaseSync(":memory:");
  const db = {
    all: (sql, ...values) => sqlite.prepare(sql).all(...values),
    run: (sql, ...values) => Number(sqlite.prepare(sql).run(...values).changes),
    whole: (work) => work(),
  } as Database;
  const clock = { now: 1_800_000_000_000 };
  const make = (own = pin, keys = KEYS) => new Vault(db, keys, own, () => clock.now);
  return { clock, make, vault: make(), saved: () => JSON.stringify(sqlite.prepare("SELECT * FROM vault").all()) };
}

describe("the PIN", () => {
  test("four characters are enough, fewer are like none", () => {
    expect(vault("1234").vault.checkPin("1234", "a")).toEqual({ ok: true });
    for (const pin of ["123", ""]) expect(vault(pin).vault.checkPin(pin, "a")).toEqual({ ok: false, why: "unset" });
  });

  test("five wrong ones close it for that address for 15 minutes, also for the right one", () => {
    const { vault: v, clock } = vault();
    for (let i = 1; i < LIMITS.wrong; i++) expect(v.checkPin("0", "a")).toEqual({ ok: false, why: "wrong" });
    expect(v.checkPin("0", "a")).toMatchObject({ why: "locked" });
    expect(v.checkPin("2468", "a")).toEqual({ ok: false, why: "locked", waitMs: LIMITS.waitMs });
    expect(v.checkPin("2468", "b")).toEqual({ ok: true });
    clock.now += LIMITS.waitMs + 1;
    expect(v.checkPin("2468", "a")).toEqual({ ok: true });
  });

  test("guesses from many addresses run out too, and a new PIN starts over", () => {
    const { vault: v, make } = vault();
    for (let i = 0; i < LIMITS.wrongPerDay; i++) v.checkPin("0", `address ${i}`);
    expect(v.checkPin("2468", "the owner's")).toEqual({ ok: false, why: "locked-for-all", waitMs: 24 * HOUR });
    expect(make("8642").checkPin("8642", "the owner's")).toEqual({ ok: true });
    const again = vault();
    for (let i = 0; i < LIMITS.wrongPerDay; i++) again.vault.checkPin("0", `address ${i}`);
    again.clock.now += 24 * HOUR + 1;
    expect(again.vault.checkPin("2468", "the owner's")).toEqual({ ok: true });
  });

  test("isn't in the storage, not even as something it could be found from", () => {
    const { vault: v, saved } = vault();
    v.checkPin("2468", "a");
    expect(saved()).toContain(KEYS.fingerprint("2468"));
    expect(new Keys("l".repeat(32)).fingerprint("2468")).not.toBe(KEYS.fingerprint("2468"));
    expect(saved()).not.toContain("2468\"");
  });
});

describe("an assistant on its way in", () => {
  const what = { request: { clientId: "c" }, who: { name: "Test", host: "h", ownComputer: false }, browser: "mine" } as unknown as Parameters<Vault["connecting"]>[0];
  test("belongs to one browser, ends after 15 minutes, and is let in once", () => {
    const { vault: v, clock, saved } = vault();
    const id = v.connecting(what);
    expect(saved()).not.toContain("Test");
    expect(v.connection(id, "another")).toBeUndefined();
    expect(v.connection(id, "mine")).toEqual(what);
    expect([v.connected(id), v.connected(id)]).toEqual([true, false]);
    const late = v.connecting(what);
    clock.now += LIMITS.connectMs + 1;
    expect([v.connection(late, "mine"), v.connected(late)]).toEqual([undefined, false]);
  });
  test("a limit counts nothing when another one is full", () => {
    const { vault: v, clock } = vault();
    const [mine, all] = [{ what: "a", most: 1, ms: HOUR }, { what: "all", most: 2, ms: HOUR }];
    expect(v.allow(mine, all)).toEqual({ ok: true });
    for (let i = 0; i < 5; i++) expect(v.allow(mine, all)).toEqual({ ok: false, waitMs: HOUR });
    expect(v.allow({ ...mine, what: "b" }, all)).toEqual({ ok: true });
    clock.now += HOUR + 1;
    expect(v.allow(mine, all)).toEqual({ ok: true });
  });
});

test("a sign-in at Lidl is open for 20 minutes, and its secrets are sealed", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  later(() => vi.useRealTimers());
  const store = openStore(temporaryFolder());
  const wayIn = new WayIn(store, undefined as unknown as Lidl, KEYS.box("sign-in"));
  expect(wayIn.address()).toBeUndefined();
  wayIn.start();
  const address = wayIn.address()!;
  const state = new URL(address).searchParams.get("state")!;
  expect(String(store.note("attempt"))).not.toContain(state);
  vi.setSystemTime(Date.now() + OPEN_MS - 1000);
  expect(wayIn.address()).toBe(address);
  vi.setSystemTime(Date.now() + 2000);
  expect(wayIn.address()).toBeUndefined();
  expect(await wayIn.finish(`com.lidlplus.app://callback?code=1&state=${state}`)).toBe("none");
});

describe("keys", () => {
  test("what's sealed opens only for the same purpose, with the same key, and unchanged", () => {
    const sealed = KEYS.box("tokens").seal("secret");
    expect(KEYS.box("tokens").open(sealed)).toBe("secret");
    expect(KEYS.box("sign-in").open(sealed)).toBeUndefined();
    expect(new Keys("l".repeat(32)).box("tokens").open(sealed)).toBeUndefined();
    expect(KEYS.box("tokens").open(`${sealed.slice(0, -2)}AA`)).toBeUndefined();
    expect(KEYS.box("tokens").open("")).toBeUndefined();
    expect(KEYS.box("tokens").seal("secret")).not.toBe(sealed);
    expect(() => new Keys("k".repeat(31))).toThrow("at least 32");
  });
  test("a signed value is taken only for what it was signed for", () => {
    const signed = KEYS.sign("settings", { round: 1 });
    expect(KEYS.verify("settings", signed)).toEqual({ round: 1 });
    expect(KEYS.verify("other", signed)).toBeUndefined();
    const other = `${Buffer.from('{"round":2}').toString("base64url")}.${signed.split(".")[1]}`;
    expect(KEYS.verify("settings", other)).toBeUndefined();
    expect([same("a", "a"), same("a", "ab"), same("", "a")]).toEqual([true, false, false]);
  });
});

test("one connection counts as one address", () => {
  expect(network("192.0.2.7")).toBe("192.0.2.7");
  expect(network("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
  expect(network("2001:DB8:0001:2::9")).toBe("2001:db8:1:2");
  expect(network("2001:db8::9")).toBe("2001:db8:0:0");
  expect(network("::ffff:192.0.2.7")).toBe("192.0.2.7");
});

test("a form is taken only from this server's own pages", () => {
  const from = (headers: Record<string, string>) => ours(new Request("https://a.example/settings", { method: "POST", headers }));
  expect(from({ Origin: "https://a.example" })).toBe(true);
  expect(from({ Origin: "https://b.example" })).toBe(false);
  expect(from({ Origin: "null" })).toBe(false);
  expect(from({})).toBe(false);
  expect(from({ "Sec-Fetch-Site": "same-origin" })).toBe(true);
  expect(from({ "Sec-Fetch-Site": "same-site" })).toBe(false);
});

test("the object is asked for only inside the EU", () => {
  const of = (jurisdiction: (where: string) => unknown) => ({ LIDL: { jurisdiction, idFromName: (name: string) => name, get: (name: string) => `anywhere: ${name}` } }) as unknown as Env;
  const inside = { idFromName: (name: string) => name, get: (name: string) => `EU: ${name}` };
  expect(mine(of((where) => (where === "eu" ? inside : undefined)))).toBe("EU: owner");
  const refuses = (why: string) => of(() => { throw new Error(why); });
  expect(() => mine(refuses("Something else"))).toThrow("Something else");
  // The simulator on a developer's computer
  expect(mine(refuses("Jurisdiction restrictions are not implemented in workerd."))).toBe("anywhere: owner");
});

test("a request that ends while the key is loading doesn't stop the ones after it", async () => {
  const answers = [new Promise<string>(() => undefined), Promise.reject(new Error("Not now")), Promise.resolve("k".repeat(64))];
  const env = { LIDL: { jurisdiction: () => ({ idFromName: (name: string) => name, get: () => ({ madeKey: () => answers.shift() }) }) } } as unknown as Env;
  void keysOf(env);
  await expect(keysOf(env)).rejects.toThrow("Not now");
  const keys = await keysOf(env);
  // Loaded once: another question would get no answer
  expect(await keysOf(env)).toBe(keys);
});
