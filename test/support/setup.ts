import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach } from "vitest";
import { ownerOf } from "../../src/lidl/auth.js";
import { openStore as openFile, thisComputer } from "../../src/files.js";
import { type ClientOptions, Lidl } from "../../src/lidl/client.js";
import { sourceOf, summaryOf } from "../../src/receipt/source.js";
import type { Store } from "../../src/store.js";
import { FakeLidl } from "../emulator/lidl.js";
import { type Printed, sumOf, ticket } from "../emulator/receipts.js";

const undo: (() => unknown)[] = [];
/** Runs after the test, the latest first. */
export const later = (fn: () => unknown): void => void undo.push(fn);
afterEach(async () => {
  for (const fn of undo.splice(0).reverse()) await fn();
});

export function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "lidl-test-"));
  later(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return folder;
}

/** An imitated Lidl that this process's requests are led to */
export async function fakeLidl(): Promise<FakeLidl> {
  const lidl = await new FakeLidl().start();
  process.env["FAKE_LIDL"] = lidl.url;
  later(() => {
    delete process.env["FAKE_LIDL"];
    lidl.stop();
  });
  return lidl;
}

export function openStore(folder: string): Store {
  const store = openFile(folder);
  later(() => store.close());
  return store;
}

export const OWNER = ownerOf(`h.${Buffer.from(JSON.stringify({ sub: "person-1" })).toString("base64url")}.s`);

/** Someone who signed in some time ago: the access token has ended, and the refresh token works */
export async function signedIn(options: ClientOptions = {}) {
  const fake = await fakeLidl();
  const folder = temporaryFolder();
  const store = openStore(folder);
  store.signIn({ owner: OWNER, refresh: "first-refresh", access: null, expires: 0 });
  const lidl = new Lidl(store, thisComputer(folder), { gapMs: 0, ...options });
  return { fake, folder, store, lidl };
}

/** Saves receipts as if they had been downloaded, all at once */
export function fill(folder: string, visits: Printed[]): void {
  const db = new DatabaseSync(join(folder, "data.sqlite"));
  const add = db.prepare("INSERT INTO receipts (owner, id, at, total, store, coupons, source) VALUES (?, ?, ?, ?, ?, ?, ?)");
  db.exec("BEGIN");
  for (const v of visits) {
    const row = summaryOf({ id: v.id, date: v.date, totalAmount: sumOf(v.list) / 100, storeCode: v.store })!;
    add.run(OWNER, row.id, row.at, row.total, row.store, row.coupons, JSON.stringify(sourceOf(ticket(v))));
  }
  db.exec("COMMIT");
  db.close();
}

/** Everything on the disk, as text */
export const onDisk = (folder: string): string =>
  readdirSync(folder, { recursive: true, encoding: "utf8", withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), "latin1"))
    .join("\n");

/** Waits until something is true, however long this computer needs. */
export async function until<T>(what: string, look: () => T | Promise<T>, ms = 40_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error(`Waited in vain: ${what}`);
}
