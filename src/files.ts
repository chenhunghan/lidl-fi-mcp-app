/**
 * What a person's own computer gives: one folder with a SQLite file, and locks.
 * Several processes use them at once, one for each assistant.
 */
import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Database } from "./database.js";
import { send } from "./lidl/http.js";
import type { Place } from "./place.js";
import { Store } from "./store.js";
import { Tell } from "./tell.js";

export const DIRECTORY_VARIABLE = "LIDL_FI_MCP_APP_DIR";

/** Not imported at the top: older Node versions don't have it, and some that do print a warning when it loads. */
function sqlite(): typeof import("node:sqlite") {
  const warn = process.emitWarning;
  process.emitWarning = () => undefined;
  try {
    const found = process.getBuiltinModule?.("node:sqlite");
    if (found) return found;
  } finally {
    process.emitWarning = warn;
  }
  throw new Error(`It needs Node.js 22.13 or newer, and this is ${process.version}. Get the newest from https://nodejs.org.`);
}

/** The folder for everything this program keeps, readable by this user only. */
export function openFolder(): string {
  const folder = resolve(process.env[DIRECTORY_VARIABLE] ?? join(homedir(), ".lidl-fi-mcp-app"));
  process.umask(0o077);
  mkdirSync(folder, { recursive: true });
  if (process.platform !== "win32") chmodSync(folder, 0o700);
  return folder;
}

const isBusy = (err: unknown): boolean => (((err as { errcode?: number }).errcode ?? 0) & 0xff) === 5;
/** The file isn't a database any more */
const isBroken = (err: unknown): boolean => [11, 26].includes(((err as { errcode?: number }).errcode ?? 0) & 0xff);

export class Damaged extends Tell {}

/**
 * Something only one process on this computer may hold. The system lets go of it
 * when that process ends, however it ends. Undefined while another one has it.
 */
export function tryLock(file: string): { release(): void } | undefined {
  const db = new (sqlite().DatabaseSync)(file);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (err) {
    db.close();
    if (isBusy(err)) return undefined;
    throw err;
  }
  return { release: () => db.close() };
}

/** Waits for the lock, runs, and lets go. */
export async function locked<T>(file: string, run: () => Promise<T>, waitMs = 60_000): Promise<T> {
  let lock = tryLock(file);
  for (const end = Date.now() + waitMs; !lock; lock = tryLock(file)) {
    if (Date.now() > end) throw new Tell("Another assistant on this computer has been busy with Lidl for a while. Try again in a minute.");
    await delay(40 + Math.random() * 40);
  }
  try {
    return await run();
  } finally {
    lock.release();
  }
}

export function openStore(folder: string): Store {
  const db = new (sqlite().DatabaseSync)(join(folder, "data.sqlite"));
  const database: Database = {
    all: (sql, ...values) => db.prepare(sql).all(...values) as Record<string, unknown>[],
    run: (sql, ...values) => Number(db.prepare(sql).run(...values).changes),
    whole(work) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // SQLite has already done it
        }
        throw err;
      }
    },
    get version() {
      return Number(database.all("PRAGMA user_version")[0]?.["user_version"]);
    },
    set version(n) {
      db.exec(`PRAGMA user_version = ${n}`);
    },
    scrub: () => db.exec("VACUUM"),
    close: () => db.close(),
  };
  try {
    /*
     * fullfsync: a new sign-in token must be on the disk before the next step,
     * since Lidl has already ended the old one. secure_delete and TRUNCATE:
     * what was removed doesn't stay readable in the file or its journal.
     */
    db.exec("PRAGMA busy_timeout = 10000; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON; PRAGMA secure_delete = ON; PRAGMA journal_mode = TRUNCATE");
    return new Store(database);
  } catch (err) {
    db.close();
    if (isBroken(err)) throw new Damaged("The file with your receipts is damaged. Delete it with the command reset, and sign in again.");
    throw err;
  }
}

export const thisComputer = (folder: string): Place => ({
  here: "on this computer",
  condition: " while this assistant stays open",
  send,
  alone: (run) => locked(join(folder, "lidl.lock"), run),
  download: () => tryLock(join(folder, "download.lock")),
});
