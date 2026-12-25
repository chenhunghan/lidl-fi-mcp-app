/**
 * Signing in at Lidl: OAuth with PKCE, as the phone app does it. The client's
 * name and "secret" are the app's own and the same for everyone; the projects
 * named in docs/lidl.md all have them. Lidl accepts no other address to return to.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Tell, Unexpected } from "../tell.js";
import { type Answer, NoAnswer, type Send } from "./send.js";

export const ACCOUNTS = "https://accounts.lidl.com";
export const RETURN_SCHEME = "com.lidlplus.app";
const RETURN = `${RETURN_SCHEME}://callback`;
const CLIENT = "LidlPlusNativeClient";
const SCOPE = "openid profile offline_access lpprofile lpapis";
export const USER_AGENT = "lidl-fi-mcp-app (unofficial, a person's own assistant)";

export interface Tokens {
  access: string;
  refresh: string;
  /** When `access` ends, in milliseconds; a minute early, so it never ends on the way */
  expires: number;
}

/** Lidl doesn't accept this sign-in any more. */
export class Ended extends Error {}

/** What only the one who started a sign-in knows */
export interface Secrets {
  verifier: string;
  state: string;
}

export class Attempt {
  constructor(readonly secrets: Secrets = { verifier: randomBytes(48).toString("base64url"), state: randomBytes(24).toString("base64url") }) {}

  /** Lidl's own sign-in page. */
  get url(): string {
    const query = new URLSearchParams({
      client_id: CLIENT,
      redirect_uri: RETURN,
      response_type: "code",
      scope: SCOPE,
      state: this.secrets.state,
      code_challenge: createHash("sha256").update(this.secrets.verifier).digest("base64url"),
      code_challenge_method: "S256",
      Country: "FI",
      language: "fi-FI",
    });
    return `${ACCOUNTS}/connect/authorize?${query}`;
  }

  /** The code in the address Lidl returns to, if it answers this very attempt. Browsers copy it in several ways: alone, or in a line for a terminal. */
  codeFrom(text: string): string | undefined {
    const [, answer] = text.replaceAll("^", "").split(`${RETURN}?`);
    const query = new URLSearchParams(/^[^\s"'<>]*/.exec(answer ?? "")?.[0]);
    const [state, code] = [Buffer.from(query.get("state") ?? ""), query.get("code")];
    const mine = Buffer.from(this.secrets.state);
    return code && state.length === mine.length && timingSafeEqual(state, mine) ? code : undefined;
  }

  /** Never tried again: a code works once. */
  async finish(code: string, send: Send): Promise<Tokens> {
    try {
      return readTokens(await ask(send, { grant_type: "authorization_code", code, redirect_uri: RETURN, code_verifier: this.secrets.verifier }));
    } catch (err) {
      if (err instanceof Ended || err instanceof NoAnswer || (err instanceof Refused && err.status === 401)) throw new Tell("Lidl didn't accept the sign-in. It may have taken too long. Start again.");
      throw err;
    }
  }
}

/** Trades a refresh token for new ones. From Lidl's answer on, the old one is worth nothing, unless Lidl sends no other. */
export async function renew(refresh: string, send: Send): Promise<Tokens> {
  return readTokens(await ask(send, { grant_type: "refresh_token", refresh_token: refresh }), refresh);
}

/** A no that holds for everything here for a while. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter: string | undefined,
  ) {
    super("Lidl refused");
  }
}

function ask(send: Send, form: Record<string, string>): Promise<Answer> {
  return send(
    "POST",
    new URL("/connect/token", ACCOUNTS),
    {
      Authorization: `Basic ${Buffer.from(`${CLIENT}:secret`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    },
    new URLSearchParams(form).toString(),
  );
}

function readTokens({ status, retryAfter, body }: Answer, before?: string): Tokens {
  let answer: Record<string, unknown> = {};
  try {
    answer = (JSON.parse(body) ?? {}) as Record<string, unknown>;
  } catch {
    // Said below
  }
  // Only this says the sign-in is over; anything else can be a fault that passes
  if (status >= 400 && status < 500 && answer["error"] === "invalid_grant") throw new Ended();
  if (status === 401 || status === 403 || status === 429) throw new Refused(status, retryAfter);
  const { access_token: access, refresh_token: refresh = before, expires_in: seconds } = answer;
  if (status !== 200 || typeof access !== "string" || typeof refresh !== "string") throw new Unexpected(`status ${status} for a sign-in`);
  return { access, refresh, expires: Date.now() + (Number(seconds) > 0 ? Number(seconds) : 3600) * 1000 - 60_000 };
}

/** Whose sign-in it is: Lidl's id of the person, from the token, as a code. One that can't be read counts as someone new. */
export function ownerOf(access: string): string {
  try {
    const { sub } = JSON.parse(Buffer.from(access.split(".")[1] ?? "", "base64url").toString()) as { sub?: unknown };
    if (typeof sub === "string" && sub) return createHash("sha256").update(`lidl-fi-mcp-app ${sub}`).digest("base64url").slice(0, 16);
  } catch {
    // Not a token that can be read
  }
  return randomBytes(12).toString("base64url");
}
