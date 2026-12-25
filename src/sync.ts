/**
 * Brings what's new from Lidl. The list of receipts comes with their totals, 25
 * at a time. What was on each one is asked for only once, one at a time, newest
 * first, and goes on in the background. It can stop anywhere and goes on from
 * there the next time.
 */
import { setTimeout as delay } from "node:timers/promises";
import type { Lidl } from "./lidl/client.js";
import { Already, nobody, SignedOut } from "./lidl/client.js";
import { type Offer, readCoupons, readHomeStore, readOffers } from "./lidl/coupons.js";
import { printedTime, rowId, sourceOf, storeOf, summaryOf, timeOf } from "./receipt/source.js";
import type { Coupon, Saved, Store } from "./store.js";
import { Tell, Unexpected } from "./tell.js";
import { today } from "./units.js";

export interface SyncOptions {
  /** Between two receipts; up to a third more, so it isn't regular */
  gapMs?: number;
  /** How long a question waits for what's still missing */
  waitMs?: number;
  /** How old the list may be */
  freshMs?: number;
  /** How often a waiting question looks whether it's there */
  lookMs?: number;
  /** Where nothing may run for long (Cloudflare): how much one run in the background does, and how it asks for the next */
  runs?: { pages: number; receipts: number; wake(ms: number): void };
}

const MOST_PAGES = 400;
/** Reading the list takes some seconds. After longer than this, its first page may lack new ones */
const LONG_MS = 60_000;

export class Sync {
  private gapMs: number;
  private waitMs: number;
  private freshMs: number;
  private lookMs: number;
  private runs: SyncOptions["runs"];
  private stopped = new AbortController();
  private listing: Promise<void> | undefined;
  /** Receipts on their way to this program, by Lidl's id: whoever wants one of them waits for the same answer */
  private reading = new Map<string, Promise<void>>();
  /** Whether receipts are fetched in the background, or will be at once */
  private fetching = false;
  /** Whether it has fetched all that it could */
  private done = false;
  /** Days that someone asks about, to fetch first */
  private wanted: [from: string, to: string] = ["", "9999"];
  /** Receipts in a row that weren't understood */
  private failed = 0;
  /** Why the newest try didn't get everything. Stays until the list has been read again, so a fault isn't repeated at once */
  private problem: string | undefined;
  private offered: { store: string; at: number; list: Offer[] } | undefined;

  constructor(
    private store: Store,
    private lidl: Lidl,
    options: SyncOptions = {},
  ) {
    this.gapMs = options.gapMs ?? 3000;
    this.waitMs = options.waitMs ?? 25_000;
    this.freshMs = options.freshMs ?? 5 * 60_000;
    this.lookMs = options.lookMs ?? 100;
    this.runs = options.runs;
  }

  /** No more requests after the one that's on its way. */
  stop(): void {
    this.stopped.abort();
  }

  /** Whose receipts to answer from. Saved ones can be read after signing out too. */
  owner(): string {
    const account = this.store.account();
    if (!account) throw new SignedOut(nobody(this.lidl.place.here));
    return account.owner;
  }

  /** Gets the newest list, and starts reading what's on the receipts. */
  async list(end = Date.now() + this.waitMs): Promise<void> {
    if (!this.canAsk()) return;
    const age = Date.now() - Number(this.store.note("checked") ?? 0);
    if (this.listed() !== undefined && age >= 0 && age < this.freshMs) return this.start();
    void this.readList();
    await this.wait(() => !this.listing, end);
  }

  /** Waits for what's on the receipts of these days, for as long as a question can wait. */
  async contents(from = "", to = "9999"): Promise<void> {
    this.wanted = [from, to];
    const end = Date.now() + this.waitMs;
    await this.list(end);
    const owner = this.owner();
    await this.wait(() => {
      const { all, fetched, given } = this.store.counts(owner, from, to);
      if (all === fetched + given || (!this.fetching && this.done)) return true;
      // Also takes over when the process that fetched them has ended
      if (!this.fetching) this.start();
      return !this.fetching;
    }, end);
  }

  /** What was on one receipt, before all others. */
  async one(n: number): Promise<void> {
    const owner = this.owner();
    const receipt = this.store.receipts(owner).find((r) => r.n === n);
    if (!receipt || receipt.source || !this.canAsk()) return;
    await this.fetch(owner, receipt);
  }

  /** The coupons there are now, remembered from today on. */
  async coupons(): Promise<{ coupons: Coupon[]; odd: number }> {
    const owner = this.owner();
    const found = readCoupons(await this.lidl.coupons(await this.homeStore()));
    this.store.sawCoupons(owner, found.coupons, today());
    this.store.setNoteOf(owner, "coupons", today());
    return found;
  }

  /** The store chosen in the app, asked for once a day. Undefined while none is chosen. */
  async homeStore(): Promise<string | undefined> {
    const [day, code] = String(this.store.note("home") ?? "").split(" ");
    if (day === today()) return code;
    const owner = this.owner();
    const found = readHomeStore(await this.lidl.homeStore());
    this.store.setNoteOf(owner, "home", found && `${today()} ${found}`);
    return found;
  }

  /** This week's offers in a store. They change once or twice a week, so they're asked for once an hour at most. */
  async offers(store: string): Promise<Offer[]> {
    if (this.offered?.store !== store || Date.now() - this.offered.at > 3_600_000) this.offered = { store, at: Date.now(), list: readOffers(await this.lidl.offers(store)) };
    return this.offered.list;
  }

  /** What an answer from the receipts must say about what's missing. `contents`: the days it's about, when what was on them matters. */
  missing(contents?: [from: string | undefined, to: string | undefined]): string[] {
    const owner = this.owner();
    const signedIn = Boolean(this.store.account()?.refresh);
    // A pause is remembered, also when this program was started again since
    const problem = this.problem ?? this.lidl.paused();
    const said: string[] = [];
    if (!signedIn) said.push("Signed out: this is only what was saved before. lidl_sign_in brings the rest.");
    else if (problem) said.push(`Not up to date. ${problem}`);
    if (signedIn && this.unfinished()) said.push(`Lidl's list of receipts isn't fully read yet: ${this.store.counts(owner).all} found so far, so older ones are missing.`);
    else if (signedIn && !problem && this.listing) said.push("Lidl hasn't answered yet, so new receipts may be missing. Ask again in a minute.");
    if (contents) {
      const { all, fetched, given } = this.store.counts(owner, ...contents);
      // Signed out or paused, nothing is tried again by itself
      const resting = signedIn && !problem ? this.store.resting(owner, Date.now(), ...contents) : 0;
      const left = all - fetched - given - resting;
      if (left > 0) {
        const minutes = Math.ceil((left * (this.gapMs * 1.2 + 500)) / 60_000);
        said.push(`Incomplete: only ${fetched} of these ${all} receipts have been read from Lidl.${signedIn && !problem ? ` The rest takes about ${minutes} min${this.lidl.place.condition}. Ask again then.` : ""}`);
      }
      if (resting) said.push(`${resting} of these receipts couldn't be read from Lidl. The next try is a day after the last.`);
      if (given) said.push(`${given} of these receipts couldn't be read from Lidl.`);
    }
    const odd = this.store.leftOut(owner);
    if (odd) said.push(`${odd} entries in Lidl's list weren't understood and are left out.`);
    return said;
  }

  // How

  /** With `owner`, only while that person is the one who's signed in. */
  private canAsk(owner?: string): boolean {
    const account = this.store.account();
    return Boolean(account?.refresh) && (owner === undefined || account?.owner === owner) && !this.stopped.signal.aborted;
  }

  /**
   * The newest receipt when the list was last read: this one and all older ones
   * are here. Whoever reads the list goes on until it comes, so nothing is left
   * out when another reading broke off, or is still going on. Up to 0.2.0 it was
   * only a 1, also when some were missing: then the list is read to its end again.
   */
  private listed(): string | undefined {
    const id = this.store.note("listed");
    return typeof id === "string" ? id : undefined;
  }
  /** Whether older receipts may be missing: it was never read to its end, or a run stopped in between */
  private unfinished = (): boolean => this.listed() === undefined || this.store.note("listPage") !== undefined;

  private async wait(done: () => boolean, end: number): Promise<void> {
    while (!done() && Date.now() < end) await delay(this.lookMs);
  }

  private stopFor(err: unknown): void {
    if (err instanceof Tell) this.problem = err.message;
    else if (!this.stopped.signal.aborted) this.problem = "Something in this program went wrong while reading from Lidl.";
  }

  /** One at a time, whoever asks for it. */
  private readList(): Promise<void> {
    return (this.listing ??= this.readPages()
      .then(
        () => this.start(),
        (err: unknown) => this.stopFor(err),
      )
      .finally(() => (this.listing = undefined)));
  }

  private async readPages(): Promise<void> {
    this.problem = undefined;
    const owner = this.owner();
    const listed = this.listed();
    // Newer receipts only move the others to later pages, so no older one is missed by going on where the last run stopped
    let top = this.store.note("listTop");
    const from = top === undefined ? 1 : Number(this.store.note("listPage") ?? 1);
    let [before, begun] = ["", 0];
    for (let page = from; page < from + (this.runs?.pages ?? MOST_PAGES) && this.canAsk(owner); page++) {
      const answer = (await this.lidl.tickets(page)) as { tickets?: unknown; totalCount?: unknown; size?: unknown } | null;
      if (page === 1) begun = Date.now();
      const rows = answer?.tickets;
      if (!Array.isArray(rows)) throw new Unexpected("a list of receipts without receipts");
      const found = rows.flatMap((row) => summaryOf(row) ?? []);
      if (rows.length && !found.length) throw new Unexpected("receipts without an id, date or total");
      if (page === 1 && !rows.length && Number(answer?.totalCount) > 0) throw new Unexpected("an empty list of receipts that says it has some");
      if (!this.canAsk(owner)) return;
      this.store.addReceipts(owner, found, rows.filter((row) => !summaryOf(row)).map(rowId));
      const first = found[0]?.id ?? "";
      top ??= first;
      // The same page again: this interface doesn't have pages
      const last = rows.length === 0 || first === before || (Number(answer?.totalCount) >= 0 && Number(answer?.size) > 0 && page * Number(answer?.size) >= Number(answer?.totalCount));
      before = first;
      if (!last && !found.some((r) => r.id === listed)) {
        if (this.runs) {
          this.store.setNoteOf(owner, "listTop", top);
          this.store.setNoteOf(owner, "listPage", page + 1);
        }
        continue;
      }
      this.store.setNoteOf(owner, "listed", top);
      this.store.setNoteOf(owner, "listTop", undefined);
      this.store.setNoteOf(owner, "listPage", undefined);
      // It began in an earlier run, or the computer slept in between
      if (Date.now() - begun > LONG_MS) return this.readPages();
      this.store.setNoteOf(owner, "checked", begun);
      return;
    }
  }

  private start(): void {
    if (this.fetching || this.problem || !this.canAsk() || this.lidl.paused()) return;
    this.done = false;
    this.fetching = true;
    if (this.runs) this.runs.wake(0);
    else void this.run();
  }

  /** Fetches in the background: all of it, or as much as one run may, and then asks for the next one. */
  async run(): Promise<void> {
    this.fetching = true;
    this.done = false;
    try {
      if (this.canAsk() && !this.lidl.paused()) await this.fetchAll();
    } catch (err) {
      this.stopFor(err);
    } finally {
      this.fetching = false;
    }
    if (this.runs && !this.done && !this.problem && this.canAsk() && !this.lidl.paused()) {
      this.fetching = true;
      this.runs.wake(this.pause());
    }
  }

  /** Between two receipts */
  private pause = (): number => this.gapMs * (1 + Math.random() / 3);

  private async fetchAll(): Promise<void> {
    const lock = this.lidl.place.download();
    // Another assistant is fetching them. Looked at again while someone waits, so not too soon
    if (!lock) return void (await delay(500));
    try {
      const owner = this.owner();
      if (this.runs && this.unfinished()) return await this.readList();
      // A coupon that's never seen can't be remembered, so look once a day
      if (this.store.note("coupons") !== today()) {
        this.store.setNoteOf(owner, "coupons", today());
        await this.coupons().catch((err: unknown) => {
          if (this.lidl.paused() || !(err instanceof Tell)) throw err;
        });
      }
      const following = () => this.store.nextToFetch(owner, Date.now(), ...this.wanted);
      let left = this.runs?.receipts ?? Infinity;
      for (let next = following(); next && this.canAsk(owner); next = following()) {
        if (left-- === 0) return;
        try {
          await this.fetch(owner, next);
          this.failed = 0;
        } catch (err) {
          // One receipt can be odd; three in a row mean that something else is wrong
          if (!(err instanceof Unexpected) || ++this.failed === 3) {
            this.failed = 0;
            throw err;
          }
        }
        await delay(this.pause(), undefined, { signal: this.stopped.signal }).catch(() => undefined);
      }
      this.done = this.canAsk(owner);
    } finally {
      lock.release();
    }
  }

  private fetch(owner: string, receipt: Pick<Saved, "n" | "id" | "at">): Promise<void> {
    const { id } = receipt;
    const reading = this.reading.get(id) ?? this.read(owner, receipt).finally(() => this.reading.delete(id));
    this.reading.set(id, reading);
    return reading;
  }

  private async read(owner: string, { n, id, at }: Pick<Saved, "n" | "id" | "at">): Promise<void> {
    try {
      const ticket = await this.lidl.ticket(id, () => this.store.isFetched(n));
      if (ticket === null) throw new Unexpected("an empty receipt");
      this.store.fetched(owner, n, sourceOf(ticket), timeOf(at, printedTime(ticket)), storeOf(ticket));
    } catch (err) {
      if (err instanceof Already) return;
      if (err instanceof Unexpected) this.store.failed(n, Date.now());
      throw err;
    }
  }
}
