/**
 * The one object that does everything: it keeps the receipts and the sign-in,
 * asks Lidl one thing at a time, and answers the assistants. There's one named
 * "owner", and a second one, "keyring", that only keeps the key.
 */
import { DurableObject } from "cloudflare:workers";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Database } from "../database.js";
import { Lidl } from "../lidl/client.js";
import type { Place } from "../place.js";
import { createServer } from "../server.js";
import { Store } from "../store.js";
import { Sync } from "../sync.js";
import { type Env, keysOf, newKey } from "./env.js";
import { fetchOnce } from "./fetch-once.js";
import { type Connecting, Vault } from "./vault.js";
import { type Answer, signInAddress, WayIn } from "./way-in.js";

/** Which assistant asks, added by index.ts once the sign-in was checked */
export const GRANT = "X-Connected";

/** The free plan allows 50 requests a run, and a renewal can come on top of these */
const RUNS = { pages: 20, receipts: 10 };

/** The SDK's own logger writes to the console */
const QUIET = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

export function databaseOf(storage: DurableObjectStorage): Database {
  const all: Database["all"] = (sql, ...values) => storage.sql.exec(sql, ...values).toArray();
  all("CREATE TABLE IF NOT EXISTS version (one INTEGER PRIMARY KEY CHECK (one = 1), n INTEGER NOT NULL)");
  return {
    all,
    run(sql, ...values) {
      all(sql, ...values);
      return Number(all("SELECT changes() AS n")[0]?.["n"]);
    },
    whole: (work) => storage.transactionSync(work),
    get version() {
      return Number(all("SELECT n FROM version")[0]?.["n"] ?? 0);
    },
    set version(n) {
      all("INSERT OR REPLACE INTO version VALUES (1, ?)", n);
    },
    // Cloudflare keeps what was deleted for up to 30 days, to be able to restore it. Nothing here can shorten that
    scrub: () => undefined,
    close: () => undefined,
  };
}

/** One at a time, in the order they came. */
function queue(): Place["alone"] {
  let last: Promise<unknown> = Promise.resolve();
  return (run) => {
    const next = last.then(run);
    last = next.catch(() => undefined);
    return next;
  };
}

interface Parts {
  store: Store;
  vault: Vault;
  lidl: Lidl;
  sync: Sync;
  wayIn: WayIn;
}

export class LidlPlus extends DurableObject<Env> {
  private parts: Promise<Parts> | undefined;

  /** Only asked of the object "keyring". */
  madeKey(): string {
    const database = databaseOf(this.ctx.storage);
    database.run("CREATE TABLE IF NOT EXISTS made (one INTEGER PRIMARY KEY CHECK (one = 1), key TEXT NOT NULL)");
    database.run("INSERT OR IGNORE INTO made VALUES (1, ?)", newKey());
    return String(database.all("SELECT key FROM made")[0]?.["key"]);
  }

  private open(): Promise<Parts> {
    this.parts ??= keysOf(this.env).then((keys) => {
      const database = databaseOf(this.ctx.storage);
      const store = new Store(database, keys.box("tokens"));
      const place: Place = { here: "on this server", condition: "", send: fetchOnce, alone: queue(), download: () => ({ release: () => undefined }) };
      const lidl = new Lidl(store, place);
      const wake = (ms: number) => void this.ctx.storage.setAlarm(Date.now() + ms);
      return {
        store,
        vault: new Vault(database, keys, this.env.OWNER_PIN),
        lidl,
        sync: new Sync(store, lidl, { lookMs: 1000, runs: { ...RUNS, wake } }),
        wayIn: new WayIn(store, lidl, keys.box("sign-in")),
      };
    });
    this.parts.catch(() => (this.parts = undefined));
    return this.parts;
  }

  /** What was begun is finished, also when the one who asked has gone: Lidl may already have done it. Cloudflare's docs ask for this; the simulator does it anyway. */
  private finish<T>(work: Promise<T>): Promise<T> {
    this.ctx.waitUntil(work.catch(() => undefined));
    return work;
  }

  /** An assistant's request, already checked by index.ts. */
  override async fetch(request: Request): Promise<Response> {
    const { vault, ...parts } = await this.open();
    if (vault.isDisconnected(request.headers.get(GRANT) ?? "")) return new Response(null, { status: 401 });
    const signIn = {
      does: "Gives the address of a page on this server, where the person signs in to Lidl themselves. That has to be done on a computer, once.",
      tell: async () =>
        `The person has to open this address on a computer, not on a phone: ${signInAddress(new URL(request.url).origin, parts.store.account() !== undefined)}\nThey enter the PIN of this server there, and sign in on Lidl's own page. It says when it's done. Then ask again. Never ask for the PIN in the chat either.`,
    };
    return this.finish(createMcpHandler(() => createServer({ ...parts, signIn }), { logger: QUIET }).fetch(request));
  }

  /** The next receipts. When this ends early, Cloudflare runs it again. */
  override async alarm(): Promise<void> {
    await (await this.open()).sync.run();
  }

  // For the pages

  async checkPin(typed: string, address: string) {
    return (await this.open()).vault.checkPin(typed, address);
  }
  async allow(...limits: Parameters<Vault["allow"]>) {
    return (await this.open()).vault.allow(...limits);
  }
  async settingsRound() {
    return (await this.open()).vault.settingsRound();
  }
  async closeSettings() {
    (await this.open()).vault.closeSettings();
  }
  async connecting(what: Connecting) {
    return (await this.open()).vault.connecting(what);
  }
  async connection(id: string, browser: string) {
    return (await this.open()).vault.connection(id, browser);
  }
  async connected(id: string) {
    return (await this.open()).vault.connected(id);
  }
  async disconnect(grant: string) {
    (await this.open()).vault.disconnect(grant);
  }
  async areDisconnected(grants: string[]) {
    const { vault } = await this.open();
    return grants.map(vault.isDisconnected);
  }

  /** Whether someone is signed in at Lidl, and whether anything is saved. */
  async state(): Promise<{ signedIn: boolean; saved: boolean }> {
    const account = (await this.open()).store.account();
    return { signedIn: Boolean(account?.refresh), saved: account !== undefined };
  }
  async startSignIn(): Promise<"ready" | "paused"> {
    const { lidl, wayIn } = await this.open();
    if (lidl.signInPaused()) return "paused";
    wayIn.start();
    return "ready";
  }
  async stopSignIn(): Promise<void> {
    (await this.open()).wayIn.stop();
  }
  async lidlAddress(): Promise<string | undefined> {
    return (await this.open()).wayIn.address();
  }
  async finishSignIn(address: string): Promise<Answer> {
    const { wayIn } = await this.open();
    return this.finish(wayIn.finish(address));
  }
  async signOut(everything: boolean): Promise<void> {
    const { store } = await this.open();
    if (everything) store.forgetAll();
    else store.signOut();
  }
}
