/**
 * Everything this program asks of Lidl. One request at a time, however many
 * assistants ask, and none while Lidl has said no.
 * docs/lidl.md says which project each address and header was seen in.
 */
import { setTimeout as delay } from "node:timers/promises";
import type { Place } from "../place.js";
import type { Store } from "../store.js";
import { Tell, Unexpected } from "../tell.js";
import { inFinland } from "../units.js";
import { type Attempt, Ended, ownerOf, Refused, renew, type Tokens, USER_AGENT } from "./auth.js";
import { type Answer, type Method, NoAnswer } from "./send.js";

const TICKETS = "https://tickets.lidlplus.com";
const COUPONS = "https://coupons.lidlplus.com";
const STORES = "https://stores.lidlplus.com";
const OFFERS = "https://offers.lidlplus.com";

/** At least this long between two requests */
const GAP_MS = 700;
const MOST_PER_HOUR = 600;
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const NO_ANSWER = "Lidl didn't answer. Check the internet connection, and try again in a few minutes.";

export const nobody = (here: string): string => `Nobody is signed in to Lidl Plus ${here}.`;

export class SignedOut extends Tell {
  constructor(why: string) {
    super(`${why} If the person wants to sign in, use lidl_sign_in.`);
  }
}

/** Lidl may have done it, or not. */
export class Unknown extends Error {}

/** Nothing was asked: another assistant got it while this one waited for its turn. */
export class Already extends Error {}

/** How long to leave Lidl alone after a no: longer after each one in a row. */
export function pauseMs(status: number, retryAfter: string | undefined, before: number, now = Date.now()): number {
  const seconds = Number(retryAfter);
  const asked = !retryAfter ? 0 : Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - now || 0;
  const usual = (status === 429 ? 15 * MINUTE : 120 * MINUTE) * 2 ** Math.min(before, 10);
  return Math.min(Math.max(asked, usual), DAY);
}

export interface ClientOptions {
  gapMs?: number;
  /** Hears each answer, for the probe */
  heard?: (what: string, answer: Answer) => void;
}

export class Lidl {
  /** Set while Lidl is changing the sign-in: this process shouldn't end before it's saved */
  static renewing: Promise<unknown> | undefined;
  /** What couldn't be saved. The old one is worth nothing by now, so this is the only one there is */
  private unsaved: { old: string; tokens: Tokens } | undefined;

  constructor(
    private store: Store,
    readonly place: Place,
    private options: ClientOptions = {},
  ) {}

  // What it can ask

  tickets(page: number): Promise<unknown> {
    return this.read("receipts", new URL(`/api/v2/FI/tickets?pageNumber=${page}&onlyFavorite=false`, TICKETS), { "Accept-Language": "fi-FI" });
  }
  /** `already`: whether it's here by now, looked at when its turn comes and right before asking. Then it throws Already. */
  ticket(id: string, already?: () => boolean): Promise<unknown> {
    return this.read("receipt", new URL(`/api/v3/FI/tickets/${encodeURIComponent(id)}`, TICKETS), { "Accept-Language": "fi" }, already);
  }
  homeStore(): Promise<unknown> {
    return this.read("home store", new URL("/api/v1/users/me/favorite/FI", STORES), { "Accept-Language": "fi-FI" });
  }
  coupons(store: string | undefined): Promise<unknown> {
    return this.read("coupons", new URL("/app/api/v4/promotionslist", COUPONS), { ...COUPON_HEADERS, ...(store && { "Store-Id": store }) });
  }
  coupon(id: string): Promise<unknown> {
    return this.read("coupon", new URL(`/app/api/v4/promotionsdetails/${encodeURIComponent(id)}`, COUPONS), COUPON_HEADERS);
  }
  offers(store: string): Promise<unknown> {
    return this.read("offers", new URL(`/app/api/v4/FI/${encodeURIComponent(store)}/offers`, OFFERS), COUPON_HEADERS);
  }
  /** The one thing this program can change. Sent once; throws Unknown when nobody knows whether it worked. */
  async setCoupon(id: string, active: boolean): Promise<void> {
    const url = new URL(`/app/api/${active ? "v1" : "v2"}/promotions/${encodeURIComponent(id)}/activation`, COUPONS);
    let answer: Answer;
    try {
      answer = await this.ask("coupon change", active ? "POST" : "DELETE", url, COUPON_HEADERS);
    } catch (err) {
      if (err instanceof NoAnswer) throw new Unknown();
      throw err;
    }
    // A redirect isn't followed, and none of these says that it wasn't done
    if ((answer.status >= 300 && answer.status < 400) || answer.status === 408 || answer.status >= 500) throw new Unknown();
    if (answer.status >= 400) throw new Tell(`Lidl didn't change the coupon (status ${answer.status}). It may have ended, or can only be used some other way. The person can look at it in the Lidl Plus app.`);
  }

  /** Ends a sign-in that the person did on Lidl's page. `wanted`: whether it still is, once Lidl has answered. */
  finishSignIn(attempt: Attempt, code: string, wanted = () => true): Promise<void> {
    return this.alone(async () => {
      await this.turn({ signingIn: true });
      const tokens = await attempt.finish(code, this.place.send);
      if (!this.store.signIn({ owner: ownerOf(tokens.access), ...tokens }, wanted)) throw new Tell("The sign-in was given up in the meantime.");
    });
  }

  /** Why nobody can sign in now, if so. A sign-in that Lidl didn't renew stops only what would use it: a new one may end the pause. */
  signInPaused = (): string | undefined => (this.store.note("refusedWith") === 401 ? undefined : this.paused());

  /** Why nothing is asked of Lidl now, if so. */
  paused(): string | undefined {
    const until = Number(this.store.note("paused") ?? 0);
    if (until <= Date.now()) return undefined;
    return `Lidl refused this program's requests, so it leaves Lidl alone until ${inFinland(until)} (Finnish time). Asking again before that doesn't help.${this.store.note("refusedWith") === 401 ? " Signing in again may help, now." : ""}`;
  }

  // How it asks

  private async read(what: string, url: URL, headers: Record<string, string>, already?: () => boolean): Promise<unknown> {
    let answer: Answer;
    try {
      answer = await this.ask(what, "GET", url, headers, already);
    } catch (err) {
      if (err instanceof NoAnswer) throw new Tell(NO_ANSWER);
      throw err;
    }
    if (answer.status === 204 || (answer.status === 200 && !answer.body.trim())) return null;
    if (answer.status !== 200) throw new Unexpected(`status ${answer.status} for the ${what}`);
    try {
      return JSON.parse(answer.body) as unknown;
    } catch {
      throw new Unexpected(`no JSON for the ${what}`);
    }
  }

  /** Runs while nothing else here asks Lidl for anything. After a no from Lidl, it's left alone for a while. */
  private alone<T>(run: () => Promise<T>): Promise<T> {
    return this.place.alone(async () => {
      try {
        const result = await run();
        if (this.store.note("refusals")) this.store.setNote("refusals", undefined);
        return result;
      } catch (err) {
        if (!(err instanceof Refused)) throw err;
        const before = Number(this.store.note("refusals") ?? 0);
        this.store.setNote("refusals", before + 1);
        this.store.setNote("refusedWith", err.status);
        // A sign-in may go during a pause, and its no mustn't make that shorter
        this.store.setNote("paused", Math.max(Number(this.store.note("paused") ?? 0), Date.now() + pauseMs(err.status, err.retryAfter, before)));
        throw new Tell(this.paused());
      }
    });
  }

  private ask(what: string, method: Method, url: URL, headers: Record<string, string>, already?: () => boolean): Promise<Answer> {
    const once = async () => {
      // Before anything that could refuse: what's here needs no asking
      if (already?.()) throw new Already();
      const access = await this.access();
      await this.turn({ already });
      const answer = await this.place.send(method, url, { ...headers, Accept: "application/json", "User-Agent": USER_AGENT, Authorization: `Bearer ${access}` }, method === "POST" ? "" : undefined);
      this.options.heard?.(what, answer);
      // Refused before it was looked at, so also a change can be sent again
      if (answer.status === 401) this.store.spent(access);
      return answer;
    };
    return this.alone(async () => {
      let answer = await once();
      if (answer.status === 401) answer = await once();
      if (answer.status === 401) throw new Unexpected(`status 401 for the ${what}, also after renewing the sign-in`);
      if (answer.status === 403 || answer.status === 429) throw new Refused(answer.status, answer.retryAfter);
      return answer;
    });
  }

  /** Waits until the next request may go, and counts it. */
  private async turn({ already, signingIn }: { already?: (() => boolean) | undefined; signingIn?: boolean } = {}): Promise<void> {
    const paused = signingIn ? this.signInPaused() : this.paused();
    if (paused) throw new Tell(paused);
    const { count, oldest } = this.store.lastHour(Date.now());
    if (count >= MOST_PER_HOUR) throw new Tell(`This program has asked Lidl ${count} things in the last hour, which is its own limit. It goes on after ${inFinland(oldest + 60 * MINUTE)}.`);
    const gap = this.options.gapMs ?? GAP_MS;
    const wait = Number(this.store.note("asked") ?? 0) + gap - Date.now();
    // A clock that was set back must not stop it for long
    if (wait > 0) await delay(Math.min(wait, gap));
    if (already?.()) throw new Already();
    // Also shows, before Lidl ends a sign-in to give a new one, that the storage can be written
    this.store.countRequest(Date.now());
  }

  /** A token that works. Only one at a time gets here (`alone`), so a sign-in is never renewed twice at once. */
  private async access(): Promise<string> {
    if (this.unsaved) this.save(this.unsaved.old, this.unsaved.tokens);
    const account = this.store.account();
    if (!account?.refresh) throw new SignedOut(nobody(this.place.here));
    if (account.access && Date.now() < account.expires) return account.access;
    const old = account.refresh;
    await this.turn();
    const work = renew(old, this.place.send);
    Lidl.renewing = work.catch(() => undefined);
    try {
      const tokens = await work;
      this.save(old, tokens);
      return tokens.access;
    } catch (err) {
      // Said here: for a coupon, "no answer" would mean that it may have been changed
      if (err instanceof NoAnswer) throw new Tell(NO_ANSWER);
      if (!(err instanceof Ended)) throw err;
      this.store.signOut(old);
      throw new SignedOut("Lidl has ended the sign-in. That happens after about a month without use, or when the program was stopped while renewing it. Saved receipts still work.");
    } finally {
      Lidl.renewing = undefined;
    }
  }

  private save(old: string, tokens: Tokens): void {
    this.unsaved = { old, tokens };
    const current = this.store.renewed(old, tokens);
    this.unsaved = undefined;
    if (!current) throw new SignedOut("The sign-in was ended or changed in the meantime.");
  }
}

/** What the phone app sends for coupons and offers, as one project saw it work. The User-Agent says who really asks. */
const COUPON_HEADERS = {
  App: "com.lidl.eci.lidl.plus",
  "App-Version": "16.40.20",
  "Operating-System": "iOS",
  Country: "FI",
  "Accept-Language": "fi-FI",
};
