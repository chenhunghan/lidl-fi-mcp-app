/**
 * Signing in at Lidl, for a server that the person isn't at. Lidl returns to an
 * address that only an app can open, so the sign-in goes three ways: the server
 * starts it and keeps the secrets, the person signs in at Lidl in their own
 * browser, and the address comes back through the server's own page.
 *
 * One that nobody started here is refused: the address must have the `state` of
 * the one that's open, and only someone who entered the PIN can open one.
 */
import type { Box } from "../database.js";
import { Attempt, RETURN_SCHEME, type Secrets } from "../lidl/auth.js";
import type { Lidl } from "../lidl/client.js";
import type { Store } from "../store.js";
import { hash } from "./keys.js";

/** Lidl's own page has to be done with in this time */
export const OPEN_MS = 20 * 60_000;

export type Outcome = "done" | "failed" | "refused";
/** `not-that`: something else was pasted; `older`: from another try; `none`: nothing is open */
export type Answer = Outcome | "not-that" | "older" | "none";

/** What the person opens on a computer. While nothing is saved, the plain address leads there too, and it's easier to type. */
export const signInAddress = (origin: string, saved: boolean): string => (saved ? `${origin}/lidl` : origin);

interface Open extends Secrets {
  until: number;
  /** Hash of the code that came back. A code is good once, so it's noted before it's sent */
  used?: string;
  outcome?: Outcome;
}

export class WayIn {
  private finishing: Promise<Outcome> | undefined;

  constructor(
    private store: Store,
    private lidl: Lidl,
    private box: Box,
  ) {}

  private get open(): Open | undefined {
    const text = this.box.open(String(this.store.note("attempt") ?? ""));
    const open = text === undefined ? undefined : (JSON.parse(text) as Open);
    return open && open.until > Date.now() ? open : undefined;
  }
  private set open(open: Open) {
    this.store.setNote("attempt", this.box.seal(JSON.stringify(open)));
  }

  /** Starts one. One that's still open stays, so a second click doesn't spoil the first. */
  start(): void {
    const { open } = this;
    this.open = { ...(open && !open.used ? open : new Attempt().secrets), until: Date.now() + OPEN_MS };
  }

  /** Lidl's own page, while a sign-in is open. */
  address(): string | undefined {
    const { open } = this;
    return open && !open.used ? new Attempt(open).url : undefined;
  }

  /** The person doesn't want to after all: an answer from Lidl that's still on its way isn't taken. */
  stop(): void {
    this.store.setNote("attempt", undefined);
  }

  /** Ends it with the address that Lidl returned to. The same address again only says how it went. */
  async finish(address: string): Promise<Answer> {
    const { open } = this;
    if (!open) return "none";
    const attempt = new Attempt(open);
    const code = attempt.codeFrom(address);
    if (!code) return address.includes(`${RETURN_SCHEME}://callback`) ? "older" : "not-that";
    const used = hash(code).toString("base64url");
    if (open.used) return open.used !== used ? "older" : ((await this.finishing) ?? open.outcome ?? "failed");
    this.open = { ...open, used };
    // Stopped, signed out, or everything deleted, while Lidl answers: then nothing is saved
    const wanted = () => this.open?.used === used;
    this.finishing = this.lidl
      .finishSignIn(attempt, code, wanted)
      .then(
        (): Outcome => "done",
        (): Outcome => (this.lidl.signInPaused() ? "refused" : "failed"),
      )
      .then((outcome) => {
        if (wanted()) this.open = { ...open, used, outcome };
        this.finishing = undefined;
        return outcome;
      });
    return this.finishing;
  }
}
