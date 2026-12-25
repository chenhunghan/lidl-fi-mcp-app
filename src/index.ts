/**
 * The command. Without a word after it, it's an MCP server on stdio for the
 * assistant that started it. The others are for the person, in a terminal.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import packageJson from "../package.json" with { type: "json" };
import { Damaged, openFolder, openStore, thisComputer, tryLock } from "./files.js";
import { Lidl } from "./lidl/client.js";
import { probe } from "./probe.js";
import { createServer } from "./server.js";
import { stopHelper } from "./signin/helper.js";
import { SignIn } from "./signin/sign-in.js";
import type { Store } from "./store.js";
import { Sync } from "./sync.js";
import { Tell } from "./tell.js";

const HELP = `${packageJson.name} ${packageJson.version}, unofficial

An assistant starts it without anything after its name. You can use:
  sign-in   sign in to Lidl Plus, in your browser
  probe     show how Lidl's answers are built, without what they say
  reset     sign out and delete everything saved
`;

const say = (line: string): void => void process.stdout.write(`${line}\n`);

/** What to do before the program ends */
const tidy: (() => Promise<void>)[] = [];
let ending: Promise<void> | undefined;
/** Ends the program, but not between Lidl giving a new sign-in and saving it. */
function end(): void {
  ending ??= (async () => {
    for (const step of tidy) await step().catch(() => undefined);
    await Lidl.renewing;
    // It's saved in the step after
    setImmediate(() => process.exit());
  })();
}

async function runServer(folder: string): Promise<void> {
  // Standard output belongs to MCP, and nothing is logged anywhere
  for (const way of ["log", "info", "debug", "warn", "error"] as const) console[way] = () => undefined;
  const store = openStore(folder);
  const lidl = new Lidl(store, thisComputer(folder));
  const sync = new Sync(store, lidl);
  const signIn = new SignIn(store, lidl, folder);
  tidy.push(async () => {
    sync.stop();
    await signIn.close();
  });
  // The assistant has gone
  process.stdin.once("end", end).once("close", end);
  process.stdout.once("error", end);
  // A process that was stopped may have left its helper app behind
  const lock = tryLock(join(folder, "sign-in.lock"));
  if (lock) void stopHelper(folder).finally(() => lock.release());
  serveStdio(() => createServer({ store, lidl, sync, signIn }));
}

async function signInHere(store: Store, folder: string): Promise<boolean> {
  const lidl = new Lidl(store, thisComputer(folder));
  const paused = lidl.signInPaused();
  if (paused) throw new Tell(paused);
  const signIn = new SignIn(store, lidl, folder);
  tidy.push(() => signIn.close());
  const url = await signIn.start();
  say(`A page has opened in your browser. If it hasn't, open this address on this computer:\n${url}\n`);
  const done = await signIn.ended();
  await signIn.close();
  say(done ? "You're signed in." : "You weren't signed in.");
  return done;
}

async function main(command: string | undefined): Promise<void> {
  if (command === undefined) return runServer(openFolder());
  switch (command) {
    case "sign-in": {
      const folder = openFolder();
      process.exitCode = (await signInHere(openStore(folder), folder)) ? 0 : 1;
      break;
    }
    case "probe": {
      const folder = openFolder();
      const store = openStore(folder);
      const signedIn = Boolean(store.account()?.refresh) || (await signInHere(store, folder));
      process.exitCode = signedIn && (await probe(store, thisComputer(folder), say)) ? 0 : 1;
      break;
    }
    case "reset": {
      const folder = openFolder();
      try {
        const store = openStore(folder);
        store.forgetAll();
        store.close();
      } catch (err) {
        if (!(err instanceof Damaged)) throw err;
        for (const file of ["data.sqlite", "data.sqlite-journal"]) rmSync(join(folder, file), { force: true });
      }
      await stopHelper(folder);
      say(`You're signed out, and everything saved is deleted from ${folder}.`);
      break;
    }
    default:
      say(HELP);
      process.exitCode = ["help", "--help", "-h", "--version", "-v"].includes(command) ? 0 : 1;
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, end);
main(process.argv[2]).catch((err: unknown) => {
  // Its own words. The rest is a fault, and its text could hold personal data
  const known = err instanceof Tell || (err instanceof Error && err.constructor === Error && !("code" in err));
  process.stderr.write(`${known ? err.message : "Something in this program went wrong."}\n`);
  process.exit(1);
});
