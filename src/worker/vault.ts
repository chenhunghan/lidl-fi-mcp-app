/**
 * What keeps other people out: wrong PINs, limits, assistants that were
 * disconnected, and connections on their way. Synchronous, so no request can
 * come in between counting and deciding.
 */
import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import type { Database } from "../database.js";
import { type Keys, randomId, same } from "./keys.js";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;

export const LIMITS = {
  /** A shorter OWNER_PIN is refused, like a missing one */
  leastPin: 4,
  /** Wrong PINs from one address before it has to wait */
  wrong: 5,
  waitMs: 15 * MINUTE,
  /** Wrong PINs from everyone in 24 hours before none is accepted: guesses from many addresses run out too. Connected assistants go on, and a new OWNER_PIN starts over */
  wrongPerDay: 50,
  /** How long a page to connect an assistant is good */
  connectMs: 15 * MINUTE,
  /** How long a disconnected assistant is remembered: an unused connection ends after 60 days */
  disconnectedMs: 61 * DAY,
} as const;

export type PinAnswer = { ok: true } | { ok: false; why: "wrong" | "unset" } | { ok: false; why: "locked" | "locked-for-all"; waitMs: number };

/** An assistant that wants to be connected */
export interface Connecting {
  request: AuthRequest;
  /** `known`: its name when we know its address. `name`: what it calls itself, or its verified domain */
  who: { known?: string; name: string; host: string; ownComputer: boolean };
  /** Hash of the cookie that ties it to one browser */
  browser: string;
}

export class Vault {
  constructor(
    private db: Database,
    private keys: Keys,
    private pin: string | undefined,
    private now: () => number = Date.now,
  ) {
    db.run("CREATE TABLE IF NOT EXISTS vault (key TEXT PRIMARY KEY, value TEXT NOT NULL, ends INTEGER NOT NULL) WITHOUT ROWID");
  }

  private get<T>(key: string): T | undefined {
    const row = this.db.all("SELECT value FROM vault WHERE key = ? AND ends > ?", key, this.now())[0];
    return row && (JSON.parse(String(row["value"])) as T);
  }
  private put(key: string, value: unknown, ms: number): void {
    this.db.run("DELETE FROM vault WHERE ends <= ?", this.now());
    this.db.run("INSERT OR REPLACE INTO vault VALUES (?, ?, ?)", key, JSON.stringify(value), this.now() + ms);
  }
  private remove = (key: string): boolean => this.db.run("DELETE FROM vault WHERE key = ? AND ends > ?", key, this.now()) > 0;

  // The PIN

  checkPin(typed: string, address: string): PinAnswer {
    const { pin } = this;
    if (!pin || pin.length < LIMITS.leastPin) return { ok: false, why: "unset" };
    return this.db.whole(() => {
      this.noticeNewPin(pin);
      const now = this.now();
      const all = (this.get<number[]>("wrong") ?? []).filter((at) => at > now - DAY);
      if (all.length >= LIMITS.wrongPerDay) return { ok: false, why: "locked-for-all", waitMs: (all[0] ?? now) + DAY - now };
      const key = `wrong ${address}`;
      const mine = this.get<{ count: number; until?: number }>(key) ?? { count: 0 };
      if (mine.until && mine.until > now) return { ok: false, why: "locked", waitMs: mine.until - now };
      if (same(typed, pin)) {
        this.remove(key);
        return { ok: true };
      }
      this.put("wrong", [...all, now], DAY);
      const count = mine.count + 1;
      const locked = count >= LIMITS.wrong;
      this.put(key, { count, ...(locked && { until: now + LIMITS.waitMs }) }, LIMITS.waitMs);
      return locked ? { ok: false, why: "locked", waitMs: LIMITS.waitMs } : { ok: false, why: "wrong" };
    });
  }

  /** Only the owner of the Cloudflare account can change it, so it ends a lock that someone else caused. It also closes the settings everywhere. */
  private noticeNewPin(pin: string): void {
    const mark = this.keys.fingerprint(pin);
    const before = this.get<string>("pin");
    if (before === mark) return;
    if (before !== undefined) {
      this.db.run("DELETE FROM vault WHERE key = 'wrong' OR key LIKE 'wrong %'");
      this.closeSettings();
    }
    this.put("pin", mark, 1e13);
  }

  // The settings

  /** The cookie of open settings has this number. */
  settingsRound = (): number => this.get<number>("round") ?? 0;
  /** Closes them in every browser. */
  closeSettings(): void {
    this.put("round", this.settingsRound() + 1, 1e13);
  }

  // Assistants

  /** The OAuth library can lose a disconnection to a renewal that started before it, so the ids are refused here whatever it still has. */
  disconnect(grant: string): void {
    this.put(`gone ${grant}`, 1, LIMITS.disconnectedMs);
  }
  isDisconnected = (grant: string): boolean => this.get(`gone ${grant}`) !== undefined;

  connecting(what: Connecting): string {
    const id = randomId();
    this.put(`connecting ${id}`, this.keys.box(id).seal(JSON.stringify(what)), LIMITS.connectMs);
    return id;
  }
  /** Undefined for a browser that didn't start it, too. */
  connection(id: string, browser: string): Connecting | undefined {
    const text = this.keys.box(id).open(this.get<string>(`connecting ${id}`) ?? "");
    const found = text === undefined ? undefined : (JSON.parse(text) as Connecting);
    return found && same(found.browser, browser) ? found : undefined;
  }
  /** True for the one request that ends it, however often the button was pressed. */
  connected = (id: string): boolean => this.remove(`connecting ${id}`);

  // Limits

  /** Counts one of each, or says how long to wait: all of them are checked before any is counted. */
  allow(...limits: { what: string; most: number; ms: number }[]): { ok: true } | { ok: false; waitMs: number } {
    return this.db.whole(() => {
      const now = this.now();
      const counts = limits.map((l) => ({ ...l, ...(this.get<{ count: number; until: number }>(`limit ${l.what}`) ?? { count: 0, until: now + l.ms }) }));
      const full = counts.filter((c) => c.count >= c.most);
      if (full.length) return { ok: false, waitMs: Math.max(...full.map((c) => c.until)) - now };
      for (const c of counts) this.put(`limit ${c.what}`, { count: c.count + 1, until: c.until }, c.until - now);
      return { ok: true };
    });
  }
}
