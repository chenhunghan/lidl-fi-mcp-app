import { fork } from "node:child_process";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test, vi } from "vitest";
import { thisComputer } from "../src/files.js";
import { Attempt, ownerOf } from "../src/lidl/auth.js";
import { Already, Lidl, pauseMs, SignedOut, Unknown } from "../src/lidl/client.js";
import { MOST_BYTES } from "../src/lidl/send.js";
import { Unexpected } from "../src/tell.js";
import { fakeLidl, later, onDisk, openStore, OWNER, signedIn, temporaryFolder } from "./support/setup.js";

describe("signing in", () => {
  const attempt = async () => {
    const fake = await fakeLidl();
    const folder = temporaryFolder();
    const store = openStore(folder);
    return { fake, store, folder, lidl: new Lidl(store, thisComputer(folder), { gapMs: 0 }), attempt: new Attempt() };
  };

  test("trades the code for tokens and knows whose they are", async () => {
    const { fake, store, lidl, attempt: a } = await attempt();
    const code = a.codeFrom(fake.signInAt(a.url));
    await lidl.finishSignIn(a, code!);
    expect(store.account()).toMatchObject({ owner: OWNER, refresh: expect.stringMatching(/^refresh-/) });
    expect(await lidl.tickets(1)).toMatchObject({ totalCount: 3 });
    expect(fake.renewals).toEqual([]);
  });

  test("takes only the address that answers this very attempt", async () => {
    const { fake, attempt: a } = await attempt();
    const address = fake.signInAt(a.url);
    expect(new Attempt().codeFrom(address)).toBeUndefined();
    expect(a.codeFrom(address.replace(/state=[^&]+/, "state=x"))).toBeUndefined();
    expect(a.codeFrom(address.replace(/&state=[^&]+/, ""))).toBeUndefined();
    expect(a.codeFrom(address.replace("com.lidlplus.app", "https"))).toBeUndefined();
    expect(a.codeFrom("com.lidlplus.app://callback?error=access_denied")).toBeUndefined();
    const code = /code=([0-9a-f]{16})&/.exec(address)?.[1];
    // As browsers copy it: the address, for a terminal, and for Windows' own
    for (const copied of [` "${address}"\n`, `curl '${address}' \\\n  -H 'Upgrade-Insecure-Requests: 1'`, `curl ^"${address.replaceAll("&", "^&")}^" ^\n  -H ^"X: 1^"`]) expect(a.codeFrom(copied)).toBe(code);
  });

  test("an old code is refused and saves nothing", async () => {
    const { fake, store, lidl, attempt: a } = await attempt();
    const code = a.codeFrom(fake.signInAt(a.url))!;
    await lidl.finishSignIn(a, code);
    store.signOut();
    await expect(lidl.finishSignIn(a, code)).rejects.toThrow("Start again");
    expect(store.account()?.refresh).toBeNull();
  });

  test("a 401 for the code is a sign-in that didn't work, and the person can start again at once", async () => {
    const { fake, store, lidl, attempt: a } = await attempt();
    fake.instead = () => ({ status: 401, body: "<html></html>" });
    await expect(lidl.finishSignIn(a, a.codeFrom(fake.signInAt(a.url))!)).rejects.toThrow("Lidl didn't accept the sign-in");
    expect(lidl.paused()).toBeUndefined();
    expect(store.account()).toBeUndefined();
    expect(fake.heard).toHaveLength(1);
  });

  test("a token that can't be read never counts as the person before", () => {
    expect(ownerOf("nothing")).not.toBe(ownerOf("nothing"));
    expect(ownerOf("a.e30.c")).not.toBe(ownerOf("a.e30.c"));
  });
});

describe("renewing the sign-in", () => {
  test("saves the new token before it's used, and uses each once", async () => {
    const { fake, store, lidl } = await signedIn();
    fake.seconds = 1; // already over when it comes: a minute is taken off
    fake.instead = (h) => {
      if (h.host !== "accounts.lidl.com" && !fake.refresh.has(store.account()?.refresh ?? "")) throw new Error("not saved yet");
      return undefined;
    };
    for (let i = 0; i < 4; i++) await lidl.tickets(1);
    expect(fake.renewals).toHaveLength(4);
    expect(new Set(fake.renewals).size).toBe(4);
  });

  test("happens once when Lidl refuses the access token", async () => {
    const { fake, lidl } = await signedIn();
    await lidl.tickets(1);
    fake.access.clear();
    expect(await lidl.tickets(1)).toMatchObject({ totalCount: 3 });
    expect(fake.renewals).toHaveLength(2);
  });

  test("two processes at once renew once", async () => {
    const { fake, folder, store } = await signedIn();
    const [one, two, three] = [1, 2, 3].map(() => new Lidl(openStore(folder), thisComputer(folder), { gapMs: 0 }));
    await Promise.all([one!.tickets(1), two!.tickets(1), three!.homeStore(), one!.coupons(undefined)]);
    expect(fake.renewals).toEqual(["first-refresh"]);
    expect(fake.refresh.has(store.account()?.refresh ?? "")).toBe(true);
  });

  test("an ended sign-in signs out, and keeps the receipts", async () => {
    const { fake, store, lidl } = await signedIn();
    store.addReceipts(OWNER, [{ id: "1", at: "2025-12-19 10:00", total: 100, store: "1", coupons: null }]);
    fake.refresh.clear();
    await expect(lidl.tickets(1)).rejects.toThrow(SignedOut);
    expect(store.account()).toMatchObject({ owner: OWNER, refresh: null, access: null });
    expect(store.receipts(OWNER)).toHaveLength(1);
    const asked = fake.heard.length;
    await expect(lidl.tickets(1)).rejects.toThrow("Nobody is signed in");
    expect(fake.heard).toHaveLength(asked);
  });

  test("a fault at Lidl, or no answer, ends nothing", async () => {
    const { fake, store, lidl } = await signedIn();
    for (const reply of [{ status: 503 }, { status: 200, body: "<html>" }, "hang up"] as const) {
      fake.instead = (h) => (h.host === "accounts.lidl.com" ? reply : undefined);
      await expect(lidl.tickets(1)).rejects.toThrow();
      expect(store.account()?.refresh).toBe("first-refresh");
    }
    fake.instead = () => undefined;
    await lidl.tickets(1);
  });

  test("signing out while it renews isn't undone by it", async () => {
    const { fake, store, lidl } = await signedIn();
    fake.after = (h) => void (h.host === "accounts.lidl.com" && store.signOut());
    await expect(lidl.tickets(1)).rejects.toThrow("ended or changed in the meantime");
    expect(store.account()).toMatchObject({ refresh: null, access: null });
  });

  describe("when the process is killed", () => {
    /** Another process that asks for the receipts, with its imitation of Lidl in this one */
    const run = (folder: string) => {
      const child = fork("test/support/ask.mjs", [folder], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
      later(() => child.kill("SIGKILL"));
      return { child, ended: new Promise<void>((done) => child.once("exit", () => done())) };
    };

    test("after Lidl gave the new token but before it was saved: another try, and if Lidl is strict, signing in again", async () => {
      for (const lenient of [true, false]) {
        const { fake, folder, store, lidl } = await signedIn();
        fake.lenient = lenient;
        store.addReceipts(OWNER, [{ id: "1", at: "2025-12-19 10:00", total: 100, store: "1", coupons: null }]);
        const { child, ended } = run(folder);
        fake.after = async (h) => {
          if (h.host !== "accounts.lidl.com" || fake.renewals.length > 1) return undefined;
          child.kill("SIGKILL");
          await ended;
          return "hang up";
        };
        await ended;
        expect(fake.renewals).toEqual(["first-refresh"]);
        expect(store.account()?.refresh).toBe("first-refresh");
        // The lock is free again, and nothing on the disk is broken
        if (lenient) expect(await lidl.tickets(1)).toMatchObject({ totalCount: 3 });
        else await expect(lidl.tickets(1)).rejects.toThrow("Lidl has ended the sign-in");
        expect(store.receipts(OWNER)).toHaveLength(1);
      }
    });

    test("right after it was saved: goes on with the new one", async () => {
      const { fake, folder, lidl } = await signedIn();
      const { child, ended } = run(folder);
      fake.instead = async (h) => {
        if (h.host !== "tickets.lidlplus.com" || !child.connected) return undefined;
        child.kill("SIGKILL");
        await ended;
        return "hang up";
      };
      await ended;
      expect(await lidl.tickets(1)).toMatchObject({ totalCount: 3 });
      expect(fake.renewals).toEqual(["first-refresh"]);
    });
  });
});

describe("leaving Lidl alone", () => {
  test.each([
    [401, "<html>Huoltokatko</html>"],
    [401, '{"error":"invalid_client"}'],
    [401, "null"],
  ])("after a %i without a clear end of the sign-in (%s), which is kept, and tried less and less often however often somebody asks", async (status, body) => {
    const { fake, store, lidl } = await signedIn();
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    later(() => void vi.useRealTimers());
    const tries: number[] = [];
    fake.instead = (h) => (h.host === "accounts.lidl.com" ? (tries.push(Math.round((Date.now() - start) / 3_600_000)), { status, body }) : undefined);
    for (let minute = 0; minute < 3 * 1440; minute += 30) {
      vi.setSystemTime(start + minute * 60_000);
      await expect(lidl.tickets(1)).rejects.toThrow(/leaves Lidl alone until .* Signing in again may help, now\.$/);
    }
    expect(tries).toEqual([0, 2, 6, 14, 30, 54]);
    expect(store.account()?.refresh).toBe("first-refresh");
    fake.instead = () => undefined;
    vi.setSystemTime(start + 80 * 3_600_000);
    expect(await lidl.tickets(1)).toMatchObject({ totalCount: 3 });
    expect(store.note("refusals")).toBeUndefined();
  });

  test("after a 401 the person can sign in again at once, which ends the pause, but not after a 403 or 429", async () => {
    const { fake, folder, store, lidl } = await signedIn();
    const signIn = async (instead: typeof fake.instead) => {
      fake.instead = instead;
      const attempt = new Attempt();
      await lidl.finishSignIn(attempt, attempt.codeFrom(fake.signInAt(attempt.url))!);
    };
    const pause = () => ["paused", "refusals", "refusedWith"].map((n) => store.note(n));
    const refuse = (status: number) => () => ({ status });
    fake.instead = refuse(401);
    await expect(lidl.tickets(1)).rejects.toThrow("Signing in again may help, now.");
    const before = pause();
    expect(before.slice(1)).toEqual([1, 401]);
    // One that Lidl doesn't take either changes nothing, and nor does deleting everything
    await expect(signIn(refuse(401))).rejects.toThrow("Lidl didn't accept the sign-in");
    expect(pause()).toEqual(before);
    fake.instead = () => undefined;
    await expect(lidl.tickets(1)).rejects.toThrow("leaves Lidl alone until");
    expect(fake.renewals).toEqual([]);
    expect(fake.heard).toHaveLength(2);
    store.forgetAll();
    expect(pause()).toEqual(before);
    expect(lidl.signInPaused()).toBeUndefined();
    // It works: nothing is left of the pause
    await signIn(() => undefined);
    expect(pause()).toEqual([undefined, undefined, undefined]);
    expect(await lidl.tickets(1)).toMatchObject({ totalCount: 3 });

    for (const status of [429, 403]) {
      store.signIn({ owner: OWNER, refresh: "old", access: null, expires: 0 });
      fake.instead = refuse(401);
      await expect(lidl.tickets(1)).rejects.toThrow("Lidl refused");
      const until = Number(store.note("paused"));
      // Another no stops the sign-in too, and never makes the pause shorter
      await expect(signIn(refuse(status))).rejects.toThrow("leaves Lidl alone until");
      expect(Number(store.note("paused"))).toBeGreaterThanOrEqual(until);
      const asked = fake.heard.length;
      await expect(signIn(() => undefined)).rejects.toThrow("leaves Lidl alone until");
      expect(fake.heard).toHaveLength(asked);
      for (const name of ["paused", "refusals", "refusedWith"]) store.setNote(name, undefined);
    }

    // The program's own limit holds for a sign-in too, also during that pause
    store.signIn({ owner: OWNER, refresh: "old", access: null, expires: 0 });
    fake.instead = refuse(401);
    await expect(lidl.tickets(1)).rejects.toThrow("Lidl refused");
    const db = new DatabaseSync(join(folder, "data.sqlite"));
    db.exec(`WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i + 1 FROM n WHERE i < 600) INSERT INTO requests SELECT ${Date.now() - 1000} FROM n`);
    db.close();
    await expect(signIn(() => undefined)).rejects.toThrow("its own limit");
  });

  test.each([400, 401, 403])("but a sign-in that Lidl says has ended is forgotten, also with a %i", async (status) => {
    const { fake, store, lidl } = await signedIn();
    fake.instead = () => ({ status, body: '{"error":"invalid_grant"}' });
    await expect(lidl.tickets(1)).rejects.toThrow("Lidl has ended the sign-in");
    expect(store.account()?.refresh).toBeNull();
    expect(lidl.paused()).toBeUndefined();
    await expect(lidl.tickets(1)).rejects.toThrow("Nobody is signed in");
    expect(fake.heard).toHaveLength(1);
  });

  test("after a no, in every process, also for signing in", async () => {
    const { fake, folder, store, lidl } = await signedIn();
    await lidl.tickets(1);
    fake.instead = () => ({ status: 403 });
    await expect(lidl.homeStore()).rejects.toThrow("leaves Lidl alone until");
    const asked = fake.heard.length;
    fake.instead = () => undefined;
    const other = new Lidl(openStore(folder), thisComputer(folder), { gapMs: 0 });
    await expect(other.tickets(1)).rejects.toThrow("leaves Lidl alone until");
    const attempt = new Attempt();
    await expect(other.finishSignIn(attempt, attempt.codeFrom(fake.signInAt(attempt.url))!)).rejects.toThrow("leaves Lidl alone until");
    store.forgetAll();
    expect(lidl.paused()).toBeDefined();
    expect(fake.heard).toHaveLength(asked);
  });

  test("longer after each no in a row, and as long as Lidl asks", async () => {
    const minutes = (status: number, after: string | undefined, before: number) => pauseMs(status, after, before, Date.parse("2025-12-19T10:00:00Z")) / 60_000;
    expect([0, 1, 2, 20].map((n) => minutes(403, undefined, n))).toEqual([120, 240, 480, 1440]);
    expect([0, 1, 2, 20].map((n) => minutes(429, undefined, n))).toEqual([15, 30, 60, 1440]);
    expect([minutes(429, "3600", 0), minutes(429, "Fri, 19 Dec 2025 11:00:00 GMT", 0), minutes(429, "5", 0), minutes(429, "soon", 0), minutes(403, "9999999", 0)]).toEqual([60, 60, 15, 15, 1440]);

    const { fake, store, lidl } = await signedIn();
    fake.instead = (h) => (h.host === "accounts.lidl.com" ? undefined : { status: 429, headers: { "Retry-After": "7200" } });
    for (const refusals of [1, 2]) {
      await expect(lidl.tickets(1)).rejects.toThrow("Lidl refused");
      expect(Number(store.note("paused")) - Date.now()).toBeGreaterThan(7_190_000);
      expect(store.note("refusals")).toBe(refusals);
      store.setNote("paused", undefined);
    }
    fake.instead = () => undefined;
    await lidl.tickets(1);
    expect(store.note("refusals")).toBeUndefined();
  });

  test("between requests, also of two processes", async () => {
    const { fake, folder } = await signedIn();
    const [one, two] = [1, 2].map(() => new Lidl(openStore(folder), thisComputer(folder), { gapMs: 300 }));
    await Promise.all([one!.tickets(1), two!.tickets(1), one!.homeStore()]);
    // As noted right before each was sent: how long one takes to arrive says nothing about the pause
    const db = new DatabaseSync(join(folder, "data.sqlite"));
    const sent = db.prepare("SELECT at FROM requests ORDER BY at").all().map((row) => Number(row["at"]));
    db.close();
    expect([sent.length, fake.heard.length]).toEqual([4, 4]);
    for (const [i, at] of sent.entries()) {
      // A timer may end a little early
      if (i) expect(at - sent[i - 1]!).toBeGreaterThanOrEqual(295);
      expect(fake.heard[i]!.at).toBeGreaterThanOrEqual(at);
    }
  });

  test("when a receipt came while it waited to ask for it, also if it may not ask now", async () => {
    const { fake, store, lidl } = await signedIn();
    await lidl.tickets(1);
    const asked = fake.heard.length;
    // Not yet when its turn came, but after the pause between two requests
    const looks = [false, true];
    await expect(lidl.ticket("1", () => looks.shift()!)).rejects.toThrow(Already);
    expect(looks).toEqual([]);
    store.setNote("paused", Date.now() + 60_000);
    await expect(lidl.ticket("1", () => true)).rejects.toThrow(Already);
    expect(fake.heard).toHaveLength(asked);
  });

  test("after too many requests in an hour", async () => {
    const { fake, folder, lidl } = await signedIn();
    const db = new DatabaseSync(join(folder, "data.sqlite"));
    db.exec(`WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i + 1 FROM n WHERE i < 600) INSERT INTO requests SELECT ${Date.now() - 1000} FROM n`);
    db.close();
    await expect(lidl.tickets(1)).rejects.toThrow("its own limit");
    expect(fake.heard).toEqual([]);
  });
});

describe("answers", () => {
  test("that aren't understood say only what kind they were", async () => {
    const { fake, lidl } = await signedIn();
    fake.instead = (h) => (h.host === "accounts.lidl.com" ? undefined : { status: 200, body: "<h1>Virtanen</h1>" });
    await expect(lidl.tickets(1)).rejects.toThrow("no JSON for the receipts");
    fake.instead = (h) => (h.host === "accounts.lidl.com" ? undefined : { status: 418, body: "Virtanen" });
    const error = await lidl.ticket("5").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Unexpected);
    expect(String(error)).toContain("status 418 for the receipt");
    expect(String(error)).not.toContain("Virtanen");
  });

  test("that are too long are refused, not taken for what has come so far", async () => {
    const { fake, lidl } = await signedIn();
    let bytes = MOST_BYTES;
    // With its length given, the end comes together with the last byte, and what comes before that is an answer too
    fake.instead = (h) => (h.path.endsWith("/offers") ? { body: '{"offers":[]}'.padEnd(bytes), headers: { "Content-Length": String(bytes) } } : undefined);
    expect(await lidl.offers("FI0601")).toEqual({ offers: [] });
    bytes++;
    await expect(lidl.offers("FI0601")).rejects.toThrow("Lidl didn't answer");
  });

  test("the program says who it is, and names the country", async () => {
    const { fake, lidl } = await signedIn();
    await lidl.tickets(2);
    await lidl.coupons("FI0601");
    const [tickets, coupons] = fake.asked();
    expect(tickets).toMatchObject({ method: "GET", path: "/api/v2/FI/tickets" });
    expect(tickets?.query.get("pageNumber")).toBe("2");
    for (const h of fake.heard) expect(h.headers["user-agent"]).toMatch(/^lidl-fi-mcp-app \(unofficial/);
    expect(coupons?.headers).toMatchObject({ "store-id": "FI0601", country: "FI" });
  });
});

describe("changing a coupon", () => {
  test("is sent once each way", async () => {
    const { fake, lidl } = await signedIn();
    await lidl.setCoupon("c-coffee", true);
    expect(fake.coupons[0]?.isActivated).toBe(true);
    await lidl.setCoupon("c-coffee", false);
    expect(fake.coupons[0]?.isActivated).toBe(false);
    const sent = fake.asked(/activation/);
    expect(sent.map((h) => `${h.method} ${h.path}`)).toEqual(["POST /app/api/v1/promotions/c-coffee/activation", "DELETE /app/api/v2/promotions/c-coffee/activation"]);
    expect(sent[0]?.headers["content-length"]).toBe("0");
  });

  test("is never sent again when nobody knows whether it worked", async () => {
    const { fake, lidl } = await signedIn();
    fake.after = (h) => (/activation/.test(h.path) ? "hang up" : undefined);
    await expect(lidl.setCoupon("c-coffee", true)).rejects.toThrow(Unknown);
    fake.after = () => undefined;
    for (const status of [502, 302, 408]) {
      fake.instead = (h) => (/activation/.test(h.path) ? { status, headers: { Location: "https://coupons.lidlplus.com/" } } : undefined);
      await expect(lidl.setCoupon("c-coffee", true)).rejects.toThrow(Unknown);
    }
    expect(fake.asked(/activation/)).toHaveLength(4);
    expect(fake.asked()).toHaveLength(4);
  });

  test("that Lidl refuses is known not to have happened, also when only the sign-in fails", async () => {
    const { fake, lidl } = await signedIn();
    await expect(lidl.setCoupon("c-other", true)).rejects.toThrow("Lidl didn't change the coupon (status 404)");
    fake.access.clear();
    fake.instead = (h) => (h.host === "accounts.lidl.com" ? "hang up" : undefined);
    await expect(lidl.setCoupon("c-coffee", true)).rejects.toThrow("Lidl didn't answer");
    expect(fake.coupons[0]?.isActivated).toBe(false);
  });
});

test("tokens leave the disk with the sign-in", async () => {
  const { folder, store, lidl } = await signedIn();
  await lidl.tickets(1);
  const { refresh, access } = store.account()!;
  expect(onDisk(folder)).toContain(refresh);
  store.signOut();
  const left = onDisk(folder);
  for (const token of ["first-refresh", refresh!, access!]) expect(left).not.toContain(token);
});
