import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { randomBytes } from "node:crypto";
import { Keys } from "./keys.js";
import type { LidlPlus } from "./object.js";

export interface Env {
  /** Asked for before an assistant is connected and before the settings open */
  OWNER_PIN?: string;
  /** Optional: a key of the person's own. Without it the server makes one and keeps it in the same account */
  TOKEN_ENCRYPTION_KEY?: string;
  /** Set by the build while a copy has no update workflow: "owner/repo#branch", or "unknown" */
  UPDATES_OFF?: string;
  LIDL: DurableObjectNamespace<LidlPlus>;
  /** The connected assistants */
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
}

/** Kept, and run, only inside the EU. */
function inEu(objects: Env["LIDL"]): Env["LIDL"] {
  try {
    return objects.jurisdiction("eu");
  } catch (err) {
    // Only the runtime on a developer's computer says this. After any other error, going on would store the data anywhere
    if (err instanceof Error && err.message === "Jurisdiction restrictions are not implemented in workerd.") return objects;
    throw err;
  }
}

/** Never change the names: another name is a new, empty object. */
const object = (env: Env, name: string) => {
  const objects = inEu(env.LIDL);
  return objects.get(objects.idFromName(name));
};
/** The one that does everything. */
export const mine = (env: Env) => object(env, "owner");

/** Never the promise: the request that made it can end first, and then the others would wait for ever */
let keys: Keys | undefined;
/** With TOKEN_ENCRYPTION_KEY when it's set, else with a key that was made at first use and is kept in an object of its own. */
export async function keysOf(env: Env): Promise<Keys> {
  return (keys ??= new Keys(env.TOKEN_ENCRYPTION_KEY?.trim() || (await object(env, "keyring").madeKey())));
}
export const newKey = (): string => randomBytes(32).toString("hex");
