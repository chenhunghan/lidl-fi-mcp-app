import { describe, expect, test, vi } from "vitest";
import { thisComputer, tryLock } from "../src/files.js";
import { Lidl } from "../src/lidl/client.js";
import { Sync, type SyncOptions } from "../src/sync.js";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { longHistory, SECRETS } from "./emulator/receipts.js";
import { later, onDisk, openStore, OWNER, signedIn, until } from "./support/setup.js";

const FAST = { gapMs: 1, waitMs: 20_000 };
async function syncing(options: SyncOptions = {}) {
  const parts = await signedIn();
  const make = (more: SyncOptions = {}) => {
    const store = openStore(parts.folder);
    const sync = new Sync(store, new Lidl(store, thisComputer(parts.folder), { gapMs: 0 }), { ...FAST, ...options, ...more });
    later(() => sync.stop());
    return sync;
  };
  return { ...parts, make, sync: make() };
}
const details = /^\/api\/v3\/FI\/tickets\//;
/** Waits until nobody reads receipts in the background any more: a question can be answered before that */
const quiet = (folder: string) =>
  until("the download to end", () => {
    const lock = tryLock(join(folder, "download.lock"));
    lock?.release();
    return lock;
  });

describe("getting the receipts", () => {
  test("asks for each only once, however often and by however many", async () => {
    const { fake, folder, store, sync, make } = await syncing();
    await sync.contents();
    expect(store.counts(OWNER)).toEqual({ all: 3, fetched: 3, given: 0 });
    expect(sync.missing(["", "9999"])).toEqual([]);
    await quiet(folder);
    await sync.contents();
    await quiet(folder);
    await make().contents();
    await quiet(folder);
    expect(fake.asked(details)).toHaveLength(3);
    // The list stays fresh for some minutes
    expect(fake.asked(/v2\/FI\/tickets/)).toHaveLength(1);
    expect(store.storeNames().get("601")).toBe("Lidl Helsinki Kuvitelma");
  });

  test("keeps nothing that a receipt has besides what was bought", async () => {
    const { folder, sync } = await syncing();
    await sync.contents();
    const kept = onDisk(folder);
    for (const secret of Object.values(SECRETS)) expect(kept).not.toContain(secret);
    expect(kept).toContain("Banaani");
  });

  test("a receipt's own time counts more than the one in Lidl's list", async () => {
    const { fake, store, sync } = await syncing();
    fake.visits[0]!.at = "2025-12-15 19:02";
    fake.visits[1]!.at = "2024-02-02 10:00";
    const go = fake.hold(details);
    await sync.list();
    expect(store.receipts(OWNER).map((r) => r.at)).toEqual(["2025-12-15 17:02", "2025-12-18 18:40", "2025-12-20 00:30"]);
    go();
    await sync.contents();
    expect(store.receipts(OWNER).map((r) => r.at)).toEqual(["2025-12-15 19:02", "2025-12-18 18:40", "2025-12-20 00:30"]);
    // The next look at the list doesn't bring Lidl's time back
    await sync.contents();
    expect(store.receipts(OWNER)[0]?.at).toBe("2025-12-15 19:02");
  });

  test("receipts saved by a version that kept less of them are fetched once more, and coupons stay", async () => {
    const { fake, folder, sync, make, store } = await syncing();
    await sync.contents();
    await sync.coupons();
    const db = new DatabaseSync(join(folder, "data.sqlite"));
    db.exec(`UPDATE receipts SET source = '{"kind":"lines","lines":[]}', tries = 3, at = CASE n WHEN 1 THEN '2025-12-15 19:02' WHEN 2 THEN '2025-12-18 20:40' ELSE '2025-12-20 02:30' END; PRAGMA user_version = 0`);
    db.close();
    const later = make();
    expect(store.counts(OWNER)).toEqual({ all: 3, fetched: 0, given: 0 });
    expect(store.receipts(OWNER).map((r) => r.at)).toEqual(["2025-12-15 17:02", "2025-12-18 18:40", "2025-12-20 00:30"]);
    await later.contents();
    expect(store.receipts(OWNER).map((r) => r.source?.used?.length ?? 0)).toEqual([1, 0, 1]);
    expect(store.coupons(OWNER)).toHaveLength(2);
    // Once, not at every start
    await make().contents();
    expect(fake.asked(details)).toHaveLength(6);
  });

  test("times that a version took for UTC are put right once, without asking Lidl, and printed ones stay", async () => {
    const { fake, folder, sync, make, store } = await syncing();
    await sync.contents();
    const asked = fake.heard.length;
    const db = new DatabaseSync(join(folder, "data.sqlite"));
    // Not fetched yet, one in winter and one in summer, both on the wrong day. The third was, and has its printed time
    db.exec(`UPDATE receipts SET source = NULL, at = '2025-12-16 00:30' WHERE n = 1; UPDATE receipts SET source = NULL, at = '2025-07-06 00:15' WHERE n = 2; PRAGMA user_version = 2`);
    db.close();
    for (const round of [1, 2]) {
      make();
      expect([round, ...store.receipts(OWNER).map((r) => r.at)]).toEqual([round, "2025-07-05 21:15", "2025-12-15 22:30", "2025-12-20 00:30"]);
    }
    expect(store.counts(OWNER)).toEqual({ all: 3, fetched: 1, given: 0 });
    expect(fake.heard).toHaveLength(asked);
  });

  test("reads a long list to its end the first time, and only its start after that", async () => {
    const { fake, store, make } = await syncing();
    fake.visits = longHistory(60, 1);
    const sync = make({ freshMs: 0, gapMs: 60_000 });
    await sync.list();
    expect(store.counts(OWNER).all).toBe(60);
    expect(fake.asked(/v2\/FI\/tickets/)).toHaveLength(3);
    fake.visits.unshift({ ...fake.visits[0]!, id: "new", date: "2025-12-22T10:00:00Z" });
    await sync.list();
    expect(store.counts(OWNER).all).toBe(61);
    expect(fake.asked(/v2\/FI\/tickets/)).toHaveLength(4);
  });

  test("someone without receipts gets no warning, and then their first one", async () => {
    const { fake, store, make } = await syncing({ freshMs: 0, gapMs: 60_000 });
    const [first] = fake.visits.splice(0);
    for (const count of [0, 1]) {
      fake.visits = [first!].slice(0, count);
      const sync = make();
      await sync.list();
      expect([sync.missing(), store.counts(OWNER).all]).toEqual([[], count]);
    }
  });

  test("goes on where it stopped", async () => {
    const { fake, store, make } = await syncing();
    fake.visits = longHistory(12, 2);
    let count = 0;
    const first = make();
    fake.after = (h) => {
      if (details.test(h.path) && ++count === 5) first.stop();
      return undefined;
    };
    await first.contents();
    await until("the first to stop", () => count >= 5 && store.counts(OWNER).fetched === 5);
    await make().contents();
    expect(store.counts(OWNER)).toEqual({ all: 12, fetched: 12, given: 0 });
    expect(fake.asked(details)).toHaveLength(12);
  });

  test("a list that broke off is read again to its end", async () => {
    const { fake, store, make } = await syncing();
    fake.visits = longHistory(60, 1);
    fake.instead = (h) => (h.query.get("pageNumber") === "2" ? "hang up" : undefined);
    const sync = make({ gapMs: 60_000 });
    await sync.list();
    expect(sync.missing().join("\n")).toMatch(/Not up to date\. Lidl didn't answer.*\n.*isn't fully read yet: 25 found/);
    fake.instead = () => undefined;
    await sync.list();
    expect(store.counts(OWNER).all).toBe(60);
    expect(sync.missing()).toEqual([]);
  });

  describe("more new ones than fit on a page", () => {
    /** 40 are here from before, and 60 more are at Lidl now */
    async function many(options: SyncOptions = {}) {
      const parts = await syncing({ freshMs: 0, gapMs: 60_000, ...options });
      const all = longHistory(100, 1);
      parts.fake.visits = all.slice(60);
      await parts.sync.list();
      expect(parts.store.counts(OWNER).all).toBe(40);
      parts.fake.visits = all;
      return { ...parts, pages: () => parts.fake.asked(/v2\/FI\/tickets/).map((h) => h.query.get("pageNumber")).join(" ") };
    }
    const RUNS = { pages: 20, receipts: 10, wake: () => undefined };

    test.each([
      ["on a computer", {}],
      ["on Cloudflare", { runs: RUNS }],
    ])("a reading that breaks off in between leaves none out for good, %s", async (_, options) => {
      for (const broken of ["2", "3"]) {
        const { fake, store, sync, make, pages } = await many(options);
        fake.instead = (h) => (h.query.get("pageNumber") === broken ? "hang up" : undefined);
        await sync.list();
        expect(sync.missing()[0]).toContain("Not up to date");
        fake.instead = () => undefined;
        const next = make();
        await next.list();
        expect(next.missing()).toEqual([]);
        expect(store.counts(OWNER).all).toBe(100);
        // And after that, only the first page again
        const before = pages();
        await next.list();
        expect(pages()).toBe(`${before} 1`);
      }
    });

    test("a purchase between two pages hides no others", async () => {
      const { fake, store, sync } = await many();
      const all = fake.visits;
      fake.visits = all.slice(1);
      fake.after = (h) => {
        if (h.query.get("pageNumber") === "1") fake.visits = all;
        return undefined;
      };
      await sync.list();
      await sync.list();
      expect(sync.missing()).toEqual([]);
      expect(store.counts(OWNER).all).toBe(100);
    });

    test("an assistant that asks while another one is still reading has them all too", async () => {
      const { folder, store, make } = await many();
      const [place, two] = [thisComputer(folder), make()];
      let turns = 0;
      // The second one's whole reading comes between the first one's first page and its second
      const alone: typeof place.alone = async (run) => {
        if (++turns === 2) {
          await two.list();
          expect(two.missing()).toEqual([]);
          expect(store.counts(OWNER).all).toBe(100);
        }
        return place.alone(run);
      };
      const one = new Sync(store, new Lidl(store, { ...place, alone }, { gapMs: 0 }), { ...FAST, freshMs: 0, gapMs: 60_000 });
      later(() => one.stop());
      await one.list();
      expect(one.missing()).toEqual([]);
      expect(turns).toBeGreaterThan(1);
    });

    test.each([
      ["goes on in a later run on Cloudflare", { runs: RUNS }, 1],
      ["went on after the computer had slept", {}, 0],
    ])("a reading that %s has the newest too", async (_, options, inRuns) => {
      const { fake, store, sync, make } = await many({ ...options, freshMs: 5 * 60_000 });
      store.setNote("checked", 1);
      const all = fake.visits;
      fake.visits = all.slice(2);
      const { now } = Date;
      later(() => (Date.now = now));
      fake.instead = (h) => {
        if (h.query.get("pageNumber") !== "2") return undefined;
        if (inRuns) return "hang up";
        // A night has passed since the first page
        Date.now = () => now() + 10 * 3_600_000;
        fake.visits = all;
        return undefined;
      };
      await sync.list();
      if (inRuns) expect(sync.missing()[0]).toContain("Not up to date");
      fake.instead = () => undefined;
      fake.visits = all;
      const next = inRuns ? make() : sync;
      await next.list();
      expect(next.missing()).toEqual([]);
      expect(store.counts(OWNER).all).toBe(100);
    });

    test.each([
      ["on a computer", {}],
      ["on Cloudflare", { runs: RUNS }],
    ])("those that 0.2.0 left out come by themselves, also when that breaks off, %s", async (_, options) => {
      const { fake, folder, store, make, pages } = await many(options);
      const wrong = () => {
        const db = new DatabaseSync(join(folder, "data.sqlite"));
        db.exec("DELETE FROM notes WHERE key IN ('listed', 'listTop', 'listPage'); INSERT INTO notes VALUES ('listed', 1); INSERT OR REPLACE INTO notes VALUES ('checked', 1)");
        db.close();
      };
      await make().list();
      const db = new DatabaseSync(join(folder, "data.sqlite"));
      db.exec("DELETE FROM receipts WHERE n BETWEEN 70 AND 90");
      db.close();
      wrong();
      expect(store.counts(OWNER).all).toBe(79);
      fake.instead = (h) => (h.query.get("pageNumber") === "3" ? "hang up" : undefined);
      const first = make();
      await first.list();
      expect(first.missing().join()).toContain("isn't fully read yet");
      fake.instead = () => undefined;
      const next = make();
      await next.list();
      expect(next.missing()).toEqual([]);
      expect(store.counts(OWNER).all).toBe(100);
      // Once: after that, only its start
      const before = pages();
      await make().list();
      expect(pages()).toBe(`${before} 1`);
    });
  });

  test("the days someone asks about come first, and their answer waits for no others", async () => {
    const { fake, store, make } = await syncing();
    fake.visits = longHistory(30, 1);
    const { id, date } = fake.visits.at(-1)!;
    const old = date.slice(0, 10);
    fake.hold(new RegExp(`/tickets/(?!${id})`));
    const sync = make({ waitMs: Infinity });
    await sync.contents(old, old);
    expect(store.counts(OWNER, old, old)).toMatchObject({ all: 1, fetched: 1 });
    expect(store.counts(OWNER)).toMatchObject({ all: 30, fetched: 1 });
    // Nor has it waited until the next one was given up
    expect(sync.missing([old, old])).toEqual([]);
  });

  test("two assistants share the work, and one goes on when the other ends", async () => {
    const { fake, folder, store, make } = await syncing();
    fake.visits = longHistory(10, 1);
    const [one, two] = [make(), make()];
    const go = fake.hold(details);
    const first = one.contents();
    await until("the first receipt", () => fake.asked(details).length);
    const second = two.contents();
    one.stop();
    go();
    await Promise.all([first, second]);
    expect(store.counts(OWNER).fetched).toBe(10);
    await quiet(folder);
    expect(fake.asked(details)).toHaveLength(10);
  });

  test("doesn't wait longer than a question can, and says what's missing", async () => {
    const { fake, make } = await syncing();
    fake.visits = longHistory(200, 1);
    const first = make({ gapMs: 3000 });
    await first.list();
    first.stop();
    const sync = make({ gapMs: 3000, waitMs: 600 });
    const begun = Date.now();
    await sync.contents();
    expect(Date.now() - begun).toBeLessThan(5000);
    expect(sync.missing(["", "9999"]).join()).toMatch(/only \d of these 200 receipts have been read from Lidl\. The rest takes about 1\d min/);
  });

  test("an answer that couldn't wait for Lidl says that new receipts may be missing", async () => {
    const { fake, store, make } = await syncing({ freshMs: 0, gapMs: 60_000 });
    await make().list();
    fake.visits.unshift({ ...fake.visits[0]!, id: "new", date: "2025-12-22T10:00:00Z" });
    const go = fake.hold(/v2\/FI\/tickets/);
    const sync = make({ waitMs: 200 });
    await sync.list();
    expect(sync.missing()).toEqual(["Lidl hasn't answered yet, so new receipts may be missing. Ask again in a minute."]);
    go();
    await until("the new one", () => store.counts(OWNER).all === 4);
    await until("nothing to be missing", () => !sync.missing().length);
  });

  test("one receipt can be asked for before all others", async () => {
    const { fake, store, make } = await syncing();
    fake.visits = longHistory(30, 1);
    const sync = make({ gapMs: 60_000 });
    await sync.list();
    const oldest = store.receipts(OWNER)[0]!;
    await sync.one(oldest.n);
    expect(store.receipts(OWNER)[0]?.source?.kind).toBe("lines");
  });

  test.each([
    ["the same assistant", false],
    ["another assistant", true],
  ])("one that's already on its way to %s isn't asked for again, but waited for", async (_, another) => {
    const { fake, store, sync, make } = await syncing({ gapMs: 60_000 });
    const go = fake.hold(details);
    await sync.list();
    await until("the first receipt", () => fake.asked(details).length);
    const newest = store.receipts(OWNER).at(-1)!;
    const queued = vi.spyOn(Lidl.prototype, "ticket");
    later(() => queued.mockRestore());
    const answer = (another ? make() : sync).one(newest.n);
    // The same one needs no turn of its own, which would take some seconds more
    expect(queued).toHaveBeenCalledTimes(another ? 1 : 0);
    go();
    await answer;
    expect(store.receipts(OWNER).at(-1)?.source?.kind).toBe("lines");
    expect(fake.asked(details)).toHaveLength(1);
  });
});

describe("when something is wrong", () => {
  test("one odd receipt doesn't stop the others, and is tried again only a day later, three times", async () => {
    const { fake, folder, store, make } = await syncing();
    const odd = fake.visits[1]!.id;
    fake.instead = (h) => (h.path.endsWith(odd) ? { status: 500 } : undefined);
    for (let i = 0; i < 3; i++) await make().contents();
    expect(store.counts(OWNER)).toEqual({ all: 3, fetched: 2, given: 0 });
    expect(fake.asked(new RegExp(odd))).toHaveLength(1);
    // Asking again in a minute, as for the others, wouldn't help
    const waiting = make();
    await waiting.contents();
    expect(waiting.missing(["", "9999"])).toEqual(["1 of these receipts couldn't be read from Lidl. The next try is a day after the last."]);
    expect(waiting.missing(["2025-12-20", "2025-12-20"])).toEqual([]);
    const { n } = store.receipts(OWNER).find((r) => r.id === odd)!;
    for (const days of [2, 1]) store.failed(n, Date.now() - days * 86_400_000);
    const sync = make();
    await sync.contents();
    expect(sync.missing(["", "9999"])).toEqual(["1 of these receipts couldn't be read from Lidl."]);
    await quiet(folder);
    expect(fake.asked(new RegExp(odd))).toHaveLength(1);
  });

  test("three odd ones in a row stop it", async () => {
    const { fake, make } = await syncing();
    fake.visits = longHistory(20, 1);
    fake.instead = (h) => (details.test(h.path) ? { status: 500 } : undefined);
    const sync = make();
    await sync.contents();
    await sync.contents();
    expect(fake.asked(details)).toHaveLength(3);
    expect(sync.missing(["", "9999"]).join("\n")).toContain("Not up to date. Lidl answered in a way this program doesn't understand (status 500 for the receipt)");
  });

  test("a no from Lidl stops it at once, and what's saved still answers", async () => {
    const { fake, store, make } = await syncing();
    fake.visits = longHistory(20, 1);
    fake.instead = (h) => (details.test(h.path) && store.counts(OWNER).fetched >= 4 ? { status: 429 } : undefined);
    const sync = make();
    await sync.contents();
    const asked = fake.heard.length;
    await sync.contents();
    await make().contents();
    expect(fake.heard).toHaveLength(asked);
    expect(sync.missing(["", "9999"]).join("\n")).toMatch(/leaves Lidl alone until[^]*only 4 of these 20/);
  });

  test.each([
    ["the list", /v2\/FI\/tickets/],
    ["a receipt", details],
    ["the coupons", /promotionslist/],
    ["the home store", /favorite/],
  ])("deleting everything while %s is on its way brings nothing back", async (_, path) => {
    const { fake, folder, store, make } = await syncing();
    let deleted = 0;
    fake.after = (h) => {
      if (path.test(h.path) && !deleted++) store.forgetAll();
      return undefined;
    };
    await make().contents().catch(() => undefined);
    await quiet(folder);
    expect(deleted).toBeGreaterThan(0);
    expect(store.counts(OWNER)).toEqual({ all: 0, fetched: 0, given: 0 });
    expect(onDisk(folder)).not.toMatch(/Banaani|Kahvi|Kuvitelma|Mielikuvitus|Juustot|2300601012025|FI0601|refresh-/);
    // Only what keeps the program gentle with Lidl
    expect(["listed", "listTop", "listPage", "checked", "coupons", "home"].filter((key) => store.note(key) !== undefined)).toEqual([]);
  });

  test.each([
    ["the list", /v2\/FI\/tickets/, 0],
    ["a receipt", details, 1],
  ])("somebody else signing in while %s is on its way gets their own receipts only", async (_, path, before) => {
    const { fake, store, make } = await syncing();
    fake.visits = longHistory(60, 1);
    let changed = 0;
    fake.after = (h) => {
      if (path.test(h.path) && !changed++) {
        fake.refresh.add("theirs");
        store.signIn({ owner: "somebody-else", refresh: "theirs", access: null, expires: 0 });
        fake.visits = [{ ...fake.visits[0]!, id: "of-somebody-else" }];
      }
      return undefined;
    };
    const sync = make();
    await sync.contents();
    await sync.contents();
    expect(store.receipts("somebody-else").map((r) => [r.id, r.source?.kind])).toEqual([["of-somebody-else", "lines"]]);
    expect(store.note("listed")).toBe("of-somebody-else");
    // Nothing of the first person's was asked for with the other sign-in
    expect(fake.asked(details)).toHaveLength(before + 1);
  });

  test("a list it doesn't understand is said, not taken for an empty one", async () => {
    const { fake, make } = await syncing();
    for (const body of [{}, { tickets: "none" }, { tickets: [{ number: 5 }] }, [], { tickets: [], totalCount: 40, size: 25 }]) {
      fake.instead = (h) => (h.path === "/api/v2/FI/tickets" ? { body: JSON.stringify(body) } : undefined);
      const sync = make();
      await sync.list();
      expect(sync.missing().join("\n")).toContain("doesn't understand");
    }
  });

  test("some odd rows are counted", async () => {
    const { fake, store, sync } = await syncing();
    fake.instead = (h) => (h.path === "/api/v2/FI/tickets" ? { body: JSON.stringify({ tickets: [{ id: "a", date: "2025-12-19T10:00:00Z", totalAmount: 1 }, { id: "b" }], totalCount: 2, size: 25 }) } : undefined);
    await sync.list();
    expect(store.counts(OWNER).all).toBe(1);
    expect(sync.missing()).toContain("1 entries in Lidl's list weren't understood and are left out.");
  });

  test("odd rows are counted also after the first reading, each once, until they're understood", async () => {
    const { fake, make } = await syncing({ freshMs: 0, gapMs: 60_000 });
    const row = (id: string, more = {}) => ({ id, date: "2025-12-19T10:00:00Z", totalAmount: 1, ...more });
    let rows: unknown[] = [row("a")];
    fake.instead = (h) => (h.path === "/api/v2/FI/tickets" ? { body: JSON.stringify({ tickets: rows, totalCount: rows.length, size: 25 }) } : undefined);
    const said = async () => {
      const sync = make();
      await sync.list();
      return sync.missing().join();
    };
    expect(await said()).toBe("");
    rows = [row("c", { totalAmount: null }), row("b", { date: "today" }), ...rows];
    for (let i = 0; i < 2; i++) expect(await said()).toBe("2 entries in Lidl's list weren't understood and are left out.");
    rows = [{ total: 1 }, row("d"), row("c"), ...rows.slice(1)];
    expect(await said()).toBe("2 entries in Lidl's list weren't understood and are left out.");
    rows = rows.slice(1).map((r) => ({ ...(r as object), date: "2025-12-19T10:00:00Z" }));
    expect(await said()).toBe("1 entries in Lidl's list weren't understood and are left out.");
  });

  test("an interface without pages, or without counts, ends too", async () => {
    const { fake, make, store } = await syncing();
    const rows = longHistory(5, 1).map((v) => ({ id: v.id, date: v.date, totalAmount: 1, storeCode: v.store }));
    fake.instead = (h) => (h.path === "/api/v2/FI/tickets" ? { body: JSON.stringify({ tickets: rows }) } : undefined);
    await make({ gapMs: 60_000 }).list();
    expect(store.counts(OWNER).all).toBe(5);
    expect(fake.asked(/v2\/FI\/tickets/)).toHaveLength(2);
  });
});

test("coupons are looked at once a day, so they can be remembered", async () => {
  const { fake, folder, store, sync, make } = await syncing();
  await sync.contents();
  await quiet(folder);
  await make().contents();
  await quiet(folder);
  expect(fake.asked(/promotionslist/)).toHaveLength(1);
  expect(fake.asked(/promotionslist/)[0]?.headers["store-id"]).toBe("FI0601");
  expect(store.coupons(OWNER).map((c) => [c.title, c.everActive])).toEqual([["Kahvit", false], ["Juustot", true]]);
});

describe("in short runs, as on Cloudflare", () => {
  /** Runs that are asked for are done one after the other, each by a program that remembers nothing of the one before */
  async function inRuns(visits: number) {
    const parts = await syncing();
    parts.fake.visits = longHistory(visits, 1);
    const asked: number[] = [];
    let wanted = 0;
    const make = () => parts.make({ runs: { pages: 2, receipts: 4, wake: () => void wanted++ } });
    const runs = async () => {
      for (let i = 0; wanted && i < 100; i++) {
        wanted = 0;
        const before = parts.fake.heard.length;
        await make().run();
        asked.push(parts.fake.heard.length - before);
      }
    };
    return { ...parts, make, asked, runs, isWanted: () => wanted > 0 };
  }

  test("a long list and all receipts, a little at a time, and nothing twice", async () => {
    const { fake, store, make, asked, runs } = await inRuns(130);
    await make().list();
    // The question itself reads no more than one run may
    expect(fake.asked(/v2\/FI\/tickets/)).toHaveLength(2);
    expect(make().missing().join()).toContain("50 found so far, so older ones are missing");
    await runs();
    expect(fake.asked(/v2\/FI\/tickets/).map((h) => h.query.get("pageNumber"))).toEqual(["1", "2", "3", "4", "5", "6", "1"]);
    expect(store.counts(OWNER)).toEqual({ all: 130, fetched: 130, given: 0 });
    expect(fake.asked(details)).toHaveLength(130);
    // Pages or receipts, and the home store, the coupons and a renewal at most
    expect(Math.max(...asked)).toBeLessThanOrEqual(4 + 3);
    expect(make().missing(["", "9999"])).toEqual([]);
  });

  test("nothing more is asked for after a no, a fault, or signing out, until someone asks", async () => {
    for (const reply of [{ status: 429 }, "hang up"] as const) {
      const { fake, store, make, runs, isWanted } = await inRuns(10);
      await make().list();
      fake.instead = (h) => (details.test(h.path) && store.counts(OWNER).fetched === 6 ? reply : undefined);
      await runs();
      expect([store.counts(OWNER).fetched, isWanted()]).toEqual([6, false]);
      fake.instead = () => undefined;
      await make().list();
      // After a no, not even then
      expect(isWanted()).toBe(reply === "hang up");
      store.signOut();
      const heard = fake.heard.length;
      await runs();
      expect(fake.heard).toHaveLength(heard);
    }
  });
});
