/**
 * Finds out what nobody knows yet: whether Lidl answers for Finland, and how
 * its answers and receipts are built. Reads a handful of things, slowly, and
 * prints only their shape (shape.ts). It saves nothing of them.
 */
import { Lidl } from "./lidl/client.js";
import { readConditions, readCoupons, readHomeStore, readOffers } from "./lidl/coupons.js";
import type { Place } from "./place.js";
import { everyDiscount, read, saved } from "./receipt/parse.js";
import { printedTime, sourceOf, summaryOf } from "./receipt/source.js";
import { layoutOf, shapeOf } from "./shape.js";
import type { Store } from "./store.js";
import { Unexpected } from "./tell.js";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** Texts long enough to be a whole receipt, wherever they are in the answer */
function longTexts(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string" && value.length > 200 && (/<[a-z][^>]*>/i.test(value) || value.includes("\n"))) found.push(value);
  else if (typeof value === "object" && value !== null) for (const v of Object.values(value)) longTexts(v, found);
  return found;
}

/** Never an error's own message, except for what this program says about kinds of answers. */
const problem = (err: unknown): string => (err instanceof Unexpected ? `not understood: ${err.got}` : "refused, not answered, or a fault in this program");

/** True when everything was understood. */
export async function probe(store: Store, place: Place, print: (line: string) => void, gapMs = 2500): Promise<boolean> {
  let [requests, fine] = [0, true];
  const lidl = new Lidl(store, place, {
    gapMs,
    heard: (what, { status, type, body }) => {
      requests++;
      print(`\n[${what}] status ${status}, ${/json/i.test(type) ? "JSON" : /html/i.test(type) ? "a web page" : type ? "another type" : "no type"}${body ? "" : ", empty"}`);
      try {
        if (body) for (const line of shapeOf(JSON.parse(body))) print(line);
      } catch {
        print("  not JSON");
      }
    },
  });
  const step = async <T>(what: string, ask: () => Promise<unknown>, understand: (answer: unknown) => T, say: (understood: T) => string): Promise<T | undefined> => {
    if (lidl.paused()) return undefined;
    try {
      const understood = understand(await ask());
      print(`=> ${what}: ${say(understood)}`);
      return understood;
    } catch (err) {
      fine = false;
      print(`=> ${what}: ${problem(err)}`);
      return undefined;
    }
  };

  print("This asks Lidl for about eight things, one at a time, and changes nothing.");
  print("It prints how the answers are built: names of fields, kinds of values, and receipts");
  print("with every letter and digit covered. No names, products, prices, dates or numbers of yours.");

  const rows = await step(
    "list of receipts",
    () => lidl.tickets(1),
    (answer) => {
      const list = isObject(answer) && Array.isArray(answer["tickets"]) ? answer["tickets"] : undefined;
      if (!list) throw new Unexpected("no list");
      return list.flatMap((row) => summaryOf(row) ?? []).map((row, i) => ({ ...row, isHtml: isObject(list[i]) ? list[i]["isHtml"] : undefined }));
    },
    (found) => `${found.length} understood`,
  );
  // Those already saved that don't add up. Then the newest, one with coupons, and the oldest: the likeliest to differ
  const odd = store.receipts(store.account()?.owner ?? "").filter((r) => r.source && read(r.source, r.total)?.missing !== 0);
  const some = [...new Map([...odd.slice(-2), rows?.[0], rows?.slice(1).find((r) => r.coupons), rows?.at(-1)].flatMap((r) => (r ? [[r.id, r] as const] : []))).values()].slice(0, 3);
  for (const row of some) {
    await step(
      "one receipt",
      () => lidl.ticket(row.id),
      (ticket) => {
        for (const text of longTexts(ticket)) {
          print("  Its layout, covered:");
          for (const line of layoutOf(text)) print(line);
        }
        const source = sourceOf(ticket);
        const printed = printedTime(ticket);
        const hours = printed === undefined ? undefined : Math.round((Date.parse(`${printed}Z`) - Date.parse(`${row.at}Z`)) / 360_000) / 10;
        return { kind: source.kind, lines: source.lines?.length ?? source.items?.length ?? 0, receipt: read(source, row.total), said: source.saved, used: source.used?.length ?? 0, hours };
      },
      ({ kind, lines, receipt, said, used, hours }) => {
        if (!receipt) {
          fine = false;
          return `not understood (${kind}, ${lines} lines)`;
        }
        // What's in the list counts until a receipt has been fetched, so a difference matters
        if (receipt.missing || hours) fine = false;
        const count = (of: string) => receipt.items.filter((i) => i.kind === of).length;
        const discounts = everyDiscount(receipt);
        const compared = (total: number | undefined, lines: number) => (total === undefined ? "not printed" : total === lines ? "the same as its lines" : "NOT the same as its lines");
        return `${kind}, ${lines} lines: ${count("product")} products, ${count("deposit")} deposits, ${count("other")} others, ${discounts.length} discounts, ${used} named as used; ${receipt.missing === 0 ? "adds up to the total" : Math.abs(receipt.missing) <= 2 ? "differs from the total by a cent or two" : "DOESN'T add up to the total"}. Saved in all: ${compared(said?.all, saved(discounts))}. With Lidl Plus: ${compared(said?.plus, saved(discounts.filter((d) => d.plus)))}. Its printed time: ${hours === undefined ? "not found" : hours === 0 ? "the same as in the list" : `NOT the same as in the list, but ${Math.abs(hours)} hours ${hours < 0 ? "before" : "after"} it`}`;
      },
    );
  }

  const home = await step("home store", () => lidl.homeStore(), readHomeStore, (code) => (code ? "understood" : "none chosen, or not understood"));
  const coupons = await step(
    "coupons",
    () => lidl.coupons(home),
    readCoupons,
    ({ coupons: list, odd }) => {
      if (odd) fine = false;
      return `${list.length} understood, ${odd} not, ${list.filter((c) => c.active).length} active, ${list.filter((c) => c.ends).length} with an end; Finnish letters in them: ${list.some((c) => /[äöÄÖ]/.test(`${c.title} ${c.discount}`)) ? "yes" : "no"}`;
    },
  );
  const first = coupons?.coupons[0];
  if (first) await step("one coupon's conditions", () => lidl.coupon(first.id), readConditions, (text) => (text ? "some text" : "no text found"));
  if (home) await step("offers", () => lidl.offers(home), readOffers, (list) => `${list.length} understood, ${list.filter((o) => o.price).length} with a price`);

  if (lidl.paused()) {
    fine = false;
    print("\nLidl refused, so this stopped, and leaves Lidl alone for some hours.");
  }
  print(`\n${fine ? "Everything was understood." : "Not everything was understood."} Requests: ${requests}. You can show all of the text above to someone who helps.`);
  return fine;
}
