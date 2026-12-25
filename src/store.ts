/** What's kept, in one SQLite database (database.ts): the sign-in, the receipts and the coupons seen. */
import type { Box, Database, Row, Value } from "./database.js";
import type { Source } from "./receipt/source.js";
import { utcTime } from "./units.js";

export interface Account {
  /** Whose sign-in it is, as a code that means nothing elsewhere: receipts of two people never mix */
  owner: string;
  /** Null once signed out, when only the receipts were kept */
  refresh: string | null;
  access: string | null;
  /** When `access` ends, in milliseconds */
  expires: number;
}

export interface Saved {
  n: number;
  id: string;
  /** "2026-12-23 17:05" in Finland */
  at: string;
  total: number;
  store: string;
  /** How many coupons Lidl's list says were used; null when it doesn't say */
  coupons: number | null;
  /** What was on it; null until it has been fetched */
  source: Source | null;
}

export interface Coupon {
  id: string;
  title: string;
  discount?: string | undefined;
  description?: string | undefined;
  starts?: string | undefined;
  ends?: string | undefined;
  section?: string | undefined;
  /** Whether it says it can be used only in certain stores, online and so on */
  where?: string | undefined;
  active: boolean;
  /** Lidl's list has no word about whether it's active */
  unsaid?: true;
  /** Lidl says that it has been used */
  redeemed?: boolean | undefined;
  /** Codes of the ids that a receipt's discount may name (receipt/source.ts) */
  codes: string[];
}
export interface SeenCoupon extends Coupon {
  n: number;
  /** Days */
  first: string;
  last: string;
  everActive: boolean;
}

export class Store {
  /** `box`: hides the tokens. A person's own computer has none: who can read the file could read its key too. */
  constructor(
    private db: Database,
    private box?: Box,
  ) {
    db.run("CREATE TABLE IF NOT EXISTS account (one INTEGER PRIMARY KEY CHECK (one = 1), owner TEXT NOT NULL, refresh TEXT, access TEXT, expires INTEGER NOT NULL DEFAULT 0)");
    db.run("CREATE TABLE IF NOT EXISTS notes (key TEXT PRIMARY KEY, value) WITHOUT ROWID");
    db.run("CREATE TABLE IF NOT EXISTS requests (at INTEGER NOT NULL)");
    db.run(`CREATE TABLE IF NOT EXISTS receipts (n INTEGER PRIMARY KEY, owner TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, total INTEGER NOT NULL, store TEXT NOT NULL,
          coupons INTEGER, source TEXT, tries INTEGER NOT NULL DEFAULT 0, tried INTEGER NOT NULL DEFAULT 0, UNIQUE (owner, id))`);
    db.run("CREATE TABLE IF NOT EXISTS odd (owner TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (owner, id)) WITHOUT ROWID");
    db.run("CREATE TABLE IF NOT EXISTS stores (code TEXT PRIMARY KEY, name TEXT NOT NULL) WITHOUT ROWID");
    db.run("CREATE TABLE IF NOT EXISTS coupons (n INTEGER PRIMARY KEY, owner TEXT NOT NULL, id TEXT NOT NULL, coupon TEXT NOT NULL, first TEXT NOT NULL, last TEXT NOT NULL, active INTEGER NOT NULL, UNIQUE (owner, id))");
    this.whole(() => this.correct());
  }

  /** Corrects what an older version of this program saved. A new step gets the next number. */
  private correct(): void {
    const { version } = this.db;
    if (version >= 3) return;
    // Before 3, the times in Lidl's list were taken for UTC. Since 2, a receipt that was fetched has its printed time
    for (const r of this.all(`SELECT n, at FROM receipts ${version < 2 ? "" : "WHERE source IS NULL"}`)) this.run("UPDATE receipts SET at = ? WHERE n = ?", utcTime(String(r["at"])), Number(r["n"]));
    // Before 2, less was kept of each receipt, so they're fetched once more
    if (version < 2) this.run("UPDATE receipts SET source = NULL, tries = 0, tried = 0");
    this.db.version = 3;
  }

  close(): void {
    this.db.close();
  }

  private all(sql: string, ...values: Value[]): Row[] {
    return this.db.all(sql, ...values);
  }
  private run(sql: string, ...values: Value[]): number {
    return this.db.run(sql, ...values);
  }
  private whole<T>(work: () => T): T {
    return this.db.whole(work);
  }

  // The sign-in

  account(): Account | undefined {
    const row = this.all("SELECT owner, refresh, access, expires FROM account")[0] as Account | undefined;
    if (!row || !this.box) return row;
    const open = (sealed: string | null) => (sealed === null ? null : (this.box?.open(sealed) ?? null));
    return { ...row, refresh: open(row.refresh), access: open(row.access) };
  }
  private hidden = (token: string | null): string | null => (token === null || !this.box ? token : this.box.seal(token));

  /** `wanted`: looked at in the same step, since another process may be signing out just now. False when it wasn't any more. */
  signIn(account: Account, wanted = () => true): boolean {
    return this.whole(() => {
      if (!wanted()) return false;
      this.run("INSERT OR REPLACE INTO account VALUES (1, ?, ?, ?, ?)", account.owner, this.hidden(account.refresh), this.hidden(account.access), account.expires);
      // A pause that Lidl asked for stays: it was for this program, not for the sign-in. One because of the sign-in before ends with it
      if (this.note("refusedWith") === 401) this.run("DELETE FROM notes WHERE key IN ('paused', 'refusals', 'refusedWith')");
      this.run("DELETE FROM notes WHERE key IN ('listed', 'listTop', 'listPage', 'checked', 'home', 'coupons', 'odd')");
      return true;
    });
  }
  /** Replaces the tokens that `old` gave, in one step. False when they aren't the current ones any more: signed out, or in again. */
  renewed(old: string, tokens: { refresh: string; access: string; expires: number }): boolean {
    return this.whole(() => {
      if (this.account()?.refresh !== old) return false;
      this.run("UPDATE account SET refresh = ?, access = ?, expires = ?", this.hidden(tokens.refresh), this.hidden(tokens.access), tokens.expires);
      return true;
    });
  }
  /** Forgets the sign-in, and one that's on its way; with `old`, only if it's still that one. The receipts stay, and whose they are. */
  signOut(old?: string): void {
    this.whole(() => {
      if (old !== undefined && this.account()?.refresh !== old) return;
      this.run("UPDATE account SET refresh = NULL, access = NULL, expires = 0");
      if (old === undefined) this.run("DELETE FROM notes WHERE key IN ('attempt', 'page')");
    });
  }
  /** Lidl refused the access token: the next request asks for a new one. */
  spent(access: string): void {
    this.whole(() => {
      if (this.account()?.access === access) this.run("UPDATE account SET expires = 0");
    });
  }
  /** Everything about the person. The pause and the counted requests stay, so this can't be a way around them. */
  forgetAll(): void {
    this.whole(() => {
      for (const table of ["account", "receipts", "odd", "coupons", "stores"]) this.run(`DELETE FROM ${table}`);
      this.run("DELETE FROM notes WHERE key NOT IN ('paused', 'refusals', 'refusedWith', 'asked')");
    });
    this.db.scrub();
  }

  // Small things to remember

  note(key: string): string | number | undefined {
    return this.all("SELECT value FROM notes WHERE key = ?", key)[0]?.["value"] as string | number | undefined;
  }
  setNote(key: string, value: string | number | undefined): void {
    if (value === undefined) this.run("DELETE FROM notes WHERE key = ?", key);
    else this.run("INSERT OR REPLACE INTO notes VALUES (?, ?)", key, value);
  }
  /** A note about one person, not kept once everything was deleted, or someone else has signed in. */
  setNoteOf(owner: string, key: string, value: string | number | undefined): void {
    this.whole(() => {
      if (this.owns(owner)) this.setNote(key, value);
    });
  }

  /** Counts a request, and says how many there were in the last hour before it. */
  countRequest(now: number): void {
    this.whole(() => {
      this.run("DELETE FROM requests WHERE at < ?", now - 3_600_000);
      this.run("INSERT INTO requests VALUES (?)", now);
      this.setNote("asked", now);
    });
  }
  /** Requests in the last hour, and when the oldest of them was. */
  lastHour(now: number): { count: number; oldest: number } {
    const row = this.all("SELECT count(*) AS count, coalesce(min(at), 0) AS oldest FROM requests WHERE at >= ?", now - 3_600_000)[0];
    return { count: Number(row?.["count"]), oldest: Number(row?.["oldest"]) };
  }

  // Receipts. Each write names the owner, and does nothing once someone else, or nobody, is signed in

  private owns(owner: string): boolean {
    return this.account()?.owner === owner;
  }

  /** Adds those of a page of Lidl's list that are new here. `odd`: ids of those that weren't understood. */
  addReceipts(owner: string, found: Pick<Saved, "id" | "at" | "total" | "store" | "coupons">[], odd: string[] = []): void {
    this.whole(() => {
      if (!this.owns(owner)) return;
      for (const r of found) this.run("INSERT OR IGNORE INTO receipts (owner, id, at, total, store, coupons) VALUES (?, ?, ?, ?, ?, ?)", owner, r.id, r.at, r.total, r.store, r.coupons);
      for (const id of odd) this.run("INSERT OR IGNORE INTO odd VALUES (?, ?)", owner, id);
    });
  }
  /** How many couldn't be read, and are left alone for a day from then (nextToFetch) */
  resting(owner: string, now: number, from = "", to = "9999"): number {
    return this.all("SELECT n FROM receipts WHERE owner = ? AND source IS NULL AND tries < 3 AND tried >= ? AND at >= ? AND substr(at, 1, 10) <= ?", owner, now - 86_400_000, from, to).length;
  }
  /** How many of Lidl's list aren't here because they weren't understood. One that was, on another day, is a receipt. */
  leftOut(owner: string): number {
    return Number(this.all("SELECT count(*) AS n FROM odd WHERE owner = ? AND id NOT IN (SELECT id FROM receipts WHERE owner = ?)", owner, owner)[0]?.["n"]);
  }
  /**
   * The next receipt to fetch: first those of the days someone asks about, then
   * the newest. Leaves out those that failed too often or not long ago.
   */
  nextToFetch(owner: string, now: number, from = "", to = "9999"): Pick<Saved, "n" | "id" | "at"> | undefined {
    return this.all(
      `SELECT n, id, at FROM receipts WHERE owner = ? AND source IS NULL AND tries < 3 AND tried < ?
       ORDER BY (at >= ? AND substr(at, 1, 10) <= ?) DESC, at DESC, n LIMIT 1`,
      owner, now - 86_400_000, from, to,
    )[0] as Pick<Saved, "n" | "id" | "at"> | undefined;
  }
  isFetched(n: number): boolean {
    return this.all("SELECT 1 FROM receipts WHERE n = ? AND source IS NULL", n).length === 0;
  }
  fetched(owner: string, n: number, source: Source, at: string, store: { code: string; name: string } | undefined): void {
    this.whole(() => {
      if (!this.owns(owner)) return;
      this.run("UPDATE receipts SET source = ?, at = ? WHERE n = ? AND owner = ?", JSON.stringify(source), at, n, owner);
      if (store) this.run("INSERT OR REPLACE INTO stores VALUES (?, ?)", store.code, store.name);
    });
  }
  failed(n: number, now: number): void {
    this.run("UPDATE receipts SET tries = tries + 1, tried = ? WHERE n = ?", now, n);
  }
  /** Oldest first. Days as YYYY-MM-DD, both included. */
  receipts(owner: string, from = "", to = "9999"): Saved[] {
    return this.all("SELECT n, id, at, total, store, coupons, source FROM receipts WHERE owner = ? AND at >= ? AND substr(at, 1, 10) <= ? ORDER BY at, n", owner, from, to).map(
      (r) => ({ ...r, source: r["source"] === null ? null : JSON.parse(String(r["source"])) }) as Saved,
    );
  }
  /** How many there are, how many were fetched, and how many it gave up on. */
  counts(owner: string, from = "", to = "9999"): { all: number; fetched: number; given: number } {
    const row = this.all(
      "SELECT count(*) AS a, count(source) AS f, coalesce(sum(source IS NULL AND tries >= 3), 0) AS g FROM receipts WHERE owner = ? AND at >= ? AND substr(at, 1, 10) <= ?",
      owner, from, to,
    )[0];
    return { all: Number(row?.["a"]), fetched: Number(row?.["f"]), given: Number(row?.["g"]) };
  }
  storeNames(): Map<string, string> {
    return new Map(this.all("SELECT code, name FROM stores").map((r) => [String(r["code"]), String(r["name"])]));
  }

  // Coupons

  /** Remembers the coupons that are there today. */
  sawCoupons(owner: string, coupons: Coupon[], day: string): void {
    this.whole(() => {
      if (!this.owns(owner)) return;
      const known = new Map(this.coupons(owner).map((c) => [c.id, c]));
      for (const c of coupons) {
        const { active, ...rest } = c;
        // Lidl's list doesn't say it, only the coupon itself: what was heard once stays
        if (known.get(c.id)?.redeemed) rest.redeemed = true;
        this.run(
          `INSERT INTO coupons (owner, id, coupon, first, last, active) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (owner, id) DO UPDATE SET coupon = excluded.coupon, last = excluded.last, active = active | excluded.active`,
          owner, c.id, JSON.stringify({ ...rest, active }), day, day, Number(active),
        );
      }
    });
  }
  redeemed(owner: string, n: number): void {
    this.run("UPDATE coupons SET coupon = json_set(coupon, '$.redeemed', json('true')) WHERE owner = ? AND n = ?", owner, n);
  }
  coupons(owner: string): SeenCoupon[] {
    return this.all("SELECT n, coupon, first, last, active FROM coupons WHERE owner = ? ORDER BY n", owner).map((r) => ({
      ...(JSON.parse(String(r["coupon"])) as Coupon),
      n: Number(r["n"]),
      first: String(r["first"]),
      last: String(r["last"]),
      everActive: Boolean(r["active"]),
    }));
  }
}
