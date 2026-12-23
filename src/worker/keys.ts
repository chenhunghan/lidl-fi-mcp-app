/**
 * Sealing and signing with the server's own key. All of it is synchronous, so
 * nothing can come in between an answer from Lidl and saving it.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Box } from "../database.js";

export const LEAST_KEY = 32;

export class Keys {
  private hide: Buffer;
  private mark: Buffer;

  constructor(secret: string) {
    if (secret.length < LEAST_KEY) throw new Error(`The key needs at least ${LEAST_KEY} characters`);
    const derived = (label: string) => createHmac("sha256", secret).update(`lidl-fi-mcp-app ${label}`).digest();
    this.hide = derived("seal");
    this.mark = derived("sign");
  }

  /** Each value is bound to what it's for, so one can't be put in another's place. */
  box(what: string): Box {
    return {
      seal: (text) => {
        const nonce = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", this.hide, nonce).setAAD(Buffer.from(what));
        const hidden = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
        return Buffer.concat([nonce, cipher.getAuthTag(), hidden]).toString("base64url");
      },
      open: (sealed) => {
        try {
          const all = Buffer.from(sealed, "base64url");
          const cipher = createDecipheriv("aes-256-gcm", this.hide, all.subarray(0, 12)).setAAD(Buffer.from(what)).setAuthTag(all.subarray(12, 28));
          return Buffer.concat([cipher.update(all.subarray(28)), cipher.final()]).toString("utf8");
        } catch {
          return undefined;
        }
      },
    };
  }

  private signature = (what: string, text: string): string => createHmac("sha256", this.mark).update(`${what} ${text}`).digest("base64url");

  /** What a cookie holds: anyone can read it, nobody else can make it. */
  sign(what: string, value: unknown): string {
    const text = Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${text}.${this.signature(what, text)}`;
  }
  verify<T>(what: string, signed: string): T | undefined {
    const [text = "", signature = ""] = signed.split(".");
    if (!same(signature, this.signature(what, text))) return undefined;
    return JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as T;
  }

  /** The PIN as something that doesn't give it away: a 4-digit one could be found from a plain hash. */
  fingerprint = (pin: string): string => this.signature("pin", pin);
}

/** Takes as long for a near miss as for anything else. */
export const same = (a: string, b: string): boolean => timingSafeEqual(hash(a), hash(b));
export const hash = (text: string): Buffer => createHash("sha256").update(text).digest();
export const randomId = (): string => randomBytes(16).toString("base64url");
