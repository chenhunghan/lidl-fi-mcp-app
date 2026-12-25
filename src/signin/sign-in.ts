/**
 * One sign-in: a page of our own, then Lidl's own page in the person's own
 * browser, then the address that Lidl returns to. It comes by itself where the
 * helper app works, else the person pastes it. The password never gets here.
 */
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { languageOf } from "../html.js";
import { Attempt, RETURN_SCHEME } from "../lidl/auth.js";
import type { Lidl } from "../lidl/client.js";
import { tryLock } from "../files.js";
import type { WayIn } from "../server.js";
import type { Store } from "../store.js";
import { Tell } from "../tell.js";
import { heardAddress, startHelper, stopHelper } from "./helper.js";
import { byHandPage, donePage, failedPage, type Links, oldPage, refusedPage, startPage, stoppedPage } from "./pages.js";
import { type Ask, serve } from "./web.js";

const OPEN_MS = 20 * 60_000;
const LOOK_MS = 200;

/** Shows an address in the person's usual browser. */
export function openInBrowser(url: string): void {
  const [command = "", ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : ["xdg-open", url];
  spawn(command, args, { stdio: "ignore", detached: true })
    // The answer names the address too, for when this doesn't work
    .once("error", () => undefined)
    .unref();
}

interface Pending {
  secret: string;
  /** Its first page. Kept in the store while it's open: signing out and deleting take it away, also in another assistant */
  url: string;
  attempt: Attempt;
  /** Whether the helper app is there */
  ends: boolean;
  lock: { release(): void };
  outcome: "waiting" | "done" | "refused" | "failed" | "stopped" | "old";
  /** One address is used once, however often its form is sent */
  finishing: Promise<void> | undefined;
  finished: string | undefined;
  /** The last page has been shown */
  shown: boolean;
}

export class SignIn implements WayIn {
  readonly does = "Opens a page in the browser on this computer, where the person signs in to Lidl themselves.";
  private web: Promise<{ origin: string; close: () => void }> | undefined;
  private pending: Pending | undefined;
  /** The page of another assistant that was shown instead */
  private shared: string | undefined;
  private starting: Promise<string> | undefined;
  private watching: Promise<void> | undefined;

  constructor(
    private store: Store,
    private lidl: Lidl,
    private folder: string,
    private options: { helper?: typeof startHelper; open?: (url: string) => void; openMs?: number } = {},
  ) {}

  async tell(): Promise<string> {
    return `A page has opened in the person's browser. They sign in there, on Lidl's own page, and it says when it's done. Then ask again. If no page opened, they can open this address on this computer: ${await this.start()}`;
  }

  /** Opens the first page, or the same one again, and says its address. Doesn't wait for the person. */
  async start(): Promise<string> {
    const url = await (this.starting ??= this.begin().finally(() => (this.starting = undefined)));
    this.open(url);
    return url;
  }

  /** Waits until it has ended, one way or another. */
  async ended(): Promise<boolean> {
    const pending = this.pending;
    if (!pending) return this.endedElsewhere();
    await this.watching;
    if (pending.outcome !== "done") return false;
    // Its page must have loaded before the program ends
    for (const end = Date.now() + 5000; !pending.shown && Date.now() < end; ) await delay(50);
    await delay(300);
    return true;
  }

  /** The page is another assistant's, which lets go of its lock when that has ended. */
  private async endedElsewhere(): Promise<boolean> {
    let lock;
    while (!(lock = tryLock(join(this.folder, "sign-in.lock")))) await delay(LOOK_MS);
    lock.release();
    return this.shared !== undefined && this.store.note("signedInBy") === this.shared && Boolean(this.store.account()?.refresh);
  }

  private isWanted = (pending: Pending): boolean => pending.outcome !== "stopped" && this.store.note("page") === pending.url;

  /** The person can still finish it: after a failed try they can try again, but not after signing out. */
  private goesOn(pending: Pending): boolean {
    const open = () => pending.outcome === "waiting" || pending.outcome === "failed";
    if (open() && !this.isWanted(pending)) pending.outcome = "old";
    return open();
  }

  /** Ends one that's open, and takes the helper app away. */
  async close(): Promise<void> {
    if (this.pending && this.goesOn(this.pending)) this.pending.outcome = "old";
    await this.watching;
    (await this.web)?.close();
  }

  private open(url: string): void {
    (this.options.open ?? openInBrowser)(url);
  }

  private async begin(): Promise<string> {
    const web = await (this.web ??= serve((ask) => this.page(ask)));
    if (this.pending && this.goesOn(this.pending)) return this.pending.url;
    // One that has ended may still be tidying up
    await this.watching;
    const lock = await this.lockOrPage();
    if (typeof lock === "string") return (this.shared = lock);
    const secret = randomBytes(16).toString("base64url");
    const url = this.links(web.origin, secret).start;
    // Before the helper app is made, which takes a moment: signing out ends it from now on
    this.store.setNote("page", url);
    const ends = await (this.options.helper ?? startHelper)(this.folder, RETURN_SCHEME);
    this.pending = { secret, url, attempt: new Attempt(), ends, lock, outcome: "waiting", finishing: undefined, finished: undefined, shown: false };
    this.watching = this.watch(this.pending, web.origin);
    if (this.pending.outcome === "old") throw new Tell("The person signed out while the sign-in page was opening, so it's closed. If they want to sign in, use lidl_sign_in again.");
    return url;
  }

  /** When another assistant on this computer has a page open, the same one is shown. */
  private async lockOrPage(): Promise<{ release(): void } | string> {
    for (const end = Date.now() + 10_000; Date.now() < end; await delay(100)) {
      const lock = tryLock(join(this.folder, "sign-in.lock"));
      if (lock) return lock;
      const page = this.store.note("page");
      if (page) return String(page);
    }
    throw new Tell("Another assistant on this computer is just signing in. Try again in a minute.");
  }

  private links(origin: string, secret: string): Links {
    const to = (path: string) => `${origin}/${path}?t=${secret}`;
    return { start: to("start"), lidl: to("lidl"), byHand: to("by-hand") };
  }

  /** Looks for the address that the helper app wrote down, until the sign-in has ended. */
  private async watch(pending: Pending, origin: string): Promise<void> {
    try {
      for (const end = Date.now() + (this.options.openMs ?? OPEN_MS); this.goesOn(pending); await delay(LOOK_MS)) {
        if (Date.now() > end) pending.outcome = "old";
        const address = pending.ends ? heardAddress(this.folder) : undefined;
        if (!address) continue;
        const code = pending.attempt.codeFrom(address);
        if (code) await this.finish(pending, code);
        else pending.outcome = "failed";
        this.open(`${origin}/${pending.outcome as string}?t=${pending.secret}`);
      }
      await pending.finishing;
    } finally {
      if (pending.ends) await stopHelper(this.folder);
      this.store.setNote("page", undefined);
      pending.lock.release();
    }
  }

  private finish(pending: Pending, code: string): Promise<void> {
    if (pending.finished === code && pending.finishing) return pending.finishing;
    pending.finished = code;
    // Closing this assistant doesn't end it: the person has signed in
    return (pending.finishing = this.lidl.finishSignIn(pending.attempt, code, () => this.isWanted(pending)).then(
      () => {
        this.store.setNote("signedInBy", pending.url);
        pending.outcome = "done";
      },
      () => {
        // Stopped or closed meanwhile: that stays
        if (!this.goesOn(pending)) return;
        pending.outcome = this.lidl.signInPaused() ? "refused" : "failed";
        // The next try needs its own secrets
        pending.attempt = new Attempt();
      },
    ));
  }

  private async page(ask: Ask): Promise<Response> {
    const language = languageOf(ask.language);
    // Another assistant may show it a moment before it's ready
    await this.starting?.catch(() => undefined);
    const pending = this.pending;
    const [secret, given] = [Buffer.from(pending?.secret ?? ""), Buffer.from(ask.url.searchParams.get("t") ?? "")];
    if (!pending || secret.length !== given.length || !timingSafeEqual(secret, given) || (!this.goesOn(pending) && pending.outcome === "old")) return oldPage(language);
    if (pending.outcome === "done") {
      pending.shown = true;
      return donePage(language);
    }
    if (pending.outcome === "refused") return refusedPage(language);
    if (pending.outcome === "stopped") return stoppedPage(language);

    const links = this.links(ask.url.origin, pending.secret);
    switch (ask.url.pathname) {
      case "/failed":
        return failedPage(language, links);
      case "/lidl":
        return new Response(null, { status: 302, headers: { Location: pending.attempt.url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
      case "/by-hand": {
        if (!ask.ours) return byHandPage(language, links);
        const address = ask.form.get("address") ?? "";
        const code = pending.attempt.codeFrom(address);
        if (!code) return byHandPage(language, links, address.includes(`${RETURN_SCHEME}://callback`) ? "older" : "notThat");
        await this.finish(pending, code);
        return this.page({ ...ask, ours: false, url: new URL(`/${pending.outcome}?t=${pending.secret}`, ask.url.origin) });
      }
      default:
        if (ask.ours && ask.form.get("choice") === "no") {
          pending.outcome = "stopped";
          return stoppedPage(language);
        }
        // Another try after a failed one
        pending.outcome = "waiting";
        return startPage(language, links, pending.ends);
    }
  }
}
