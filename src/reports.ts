/**
 * Turns saved receipts, coupons and offers into short answers. Every list has a
 * limit and says what it left out. Nothing here asks Lidl for anything.
 */
import type { Offer } from "./lidl/coupons.js";
import { everyDiscount, type Item, read, type Receipt, saved } from "./receipt/parse.js";
import type { Used } from "./receipt/source.js";
import { isCoupon } from "./receipt/words.js";
import type { Coupon, Saved, SeenCoupon } from "./store.js";
import { daysBetween, euros, plain, today, weekday } from "./units.js";

export interface Visit extends Saved {
  storeName: string;
  /** Undefined until it has been fetched, and when its lines weren't understood */
  receipt: Receipt | undefined;
}

export const visitsOf = (list: Saved[], names: Map<string, string>): Visit[] =>
  list.map((r) => ({ ...r, storeName: names.get(r.store) ?? `store ${r.store}`, receipt: r.source ? read(r.source, r.total) : undefined }));

const joined = (...lines: (string | undefined | false)[]): string => lines.filter((l) => l !== undefined && l !== false).join("\n");
const some = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
const day = (at: string): string => `${weekday(at)} ${at.slice(0, 10)}`;
const left = (all: number, shown: number, what: string, how: string): string | undefined => (all > shown ? `… and ${all - shown} more ${what}. ${how}` : undefined);
const amountOf = (i: Pick<Item, "amount" | "unit">): string => `${plain(i.amount)}${i.unit === "kg" ? " kg" : " pcs"}`;
const priceOf = (cents: number, unit: Item["unit"]): string => `${euros(cents)}${unit === "kg" ? "/kg" : ""}`;
const offOf = (r: Receipt | undefined): number => (r ? saved(everyDiscount(r)) : 0);
/** What was bought, without deposits and what was given back */
const bought = (r: Receipt | undefined): Item[] => r?.items.filter((i) => i.kind === "product" && i.amount > 0) ?? [];

const NOT_ADDING_UP = (cents: number): string =>
  Math.abs(cents) <= 2
    ? `The lines and the total differ by ${euros(Math.abs(cents))}, which may be cash rounding.`
    : `Warning: the lines don't add up to the total, ${euros(Math.abs(cents))} ${cents > 0 ? "is missing from them" : "too much"}. Something on this receipt was misread or not understood, so check it in the Lidl Plus app.`;

/** What an answer from the lines of several receipts must say about those that weren't understood. */
export function unclear(visits: Visit[]): string[] {
  const unknown = visits.filter((v) => v.source && !v.receipt).length;
  // Up to 2 cents may be cash rounding
  const wrong = visits.filter((v) => Math.abs(v.receipt?.missing ?? 0) > 2).length;
  return [
    ...(unknown ? [unknown === 1 ? "1 receipt wasn't understood, so what was on it is missing here." : `${unknown} receipts weren't understood, so what was on them is missing here.`] : []),
    ...(wrong ? [`On ${some(wrong, "receipt")} the lines don't add up to the total, so something may be missing or wrong here.`] : []),
  ];
}

/** Question: which visits were there? */
export function receiptList(visits: Visit[], limit: number, period: string): string {
  if (!visits.length) return `No receipts ${period}.`;
  const newest = [...visits].reverse();
  const shown = newest.slice(0, limit);
  const lines = shown.map((v) => {
    const off = offOf(v.receipt);
    const count = bought(v.receipt).length;
    return `#${v.n} ${weekday(v.at)} ${v.at} ${v.storeName}: ${euros(v.total)}${v.receipt ? ` (${some(count, "product")}${off ? `, ${euros(off)} off` : ""}${v.receipt.missing ? ", doesn't add up" : ""})` : ""}`;
  });
  return joined(
    `${some(visits.length, "receipt")} ${period}, ${euros(total(visits))} in all:`,
    ...lines,
    left(newest.length, shown.length, "older receipts", "Give an earlier `to` date, or a higher limit."),
  );
}

const total = (visits: Visit[]): number => visits.reduce((sum, v) => sum + v.total, 0);

/** Question: what was bought at one visit? `notes` are said also when the rest is too long. */
export function oneReceipt(v: Visit, limit: number, skip: number): { text: string; notes: string[] } {
  const head = `Receipt #${v.n}, ${weekday(v.at)} ${v.at}, ${v.storeName}`;
  const r = v.receipt;
  if (!r) return { text: head, notes: [`Total ${euros(v.total)}`, v.source ? "Its lines weren't understood, so only the total is known. The person can look at it in the Lidl Plus app." : "What was on it hasn't been read from Lidl yet."] };

  const products = merged(r.items.filter((i) => i.kind === "product"));
  const shown = products.slice(skip, skip + limit);
  const deposits = r.items.filter((i) => i.kind === "deposit");
  const [paid, back] = [deposits.filter((i) => i.sum > 0), deposits.filter((i) => i.sum < 0)].map((list) => list.reduce((sum, i) => sum + i.sum, 0)) as [number, number];
  const off = offOf(r);
  const said = v.source?.saved?.all;
  const text = joined(
    head,
    ...shown.map(itemLine),
    left(products.length, skip + shown.length, "products", `Ask again with skip ${skip + shown.length}.`),
    paid > 0 && `Bottle deposits: ${euros(paid)}`,
    back < 0 && `Deposits given back: ${euros(back)}`,
    ...r.items.filter((i) => i.kind === "other").map((i) => `${i.name}: ${euros(i.sum)}`),
    ...r.discounts.map((d) => `${d.label}: ${euros(-d.saved)}`),
    off > 0 && `Discounts in all: ${euros(-off)}, already taken off`,
    said !== undefined && said !== off && `The receipt itself says ${euros(said)} saved in all, which isn't the sum of its discount lines.`,
    ...(v.source?.used ?? []).map((u) => {
      const amount = amountFor(u, v);
      return `${u.kind === "coupon" ? "Coupon" : "Offer"} used: ${nameOf(u)}${u.more ? ` (${u.more})` : ""}${amount === undefined ? "" : `, ${euros(-amount)}`}`;
    }),
  );
  return { text, notes: [`Total ${euros(v.total)}`, ...(r.missing === 0 ? [] : [NOT_ADDING_UP(r.missing)]), ...refunds(v)] };
}

function itemLine(i: Item): string {
  const one = i.unit === "pcs" && i.amount === 1000;
  const off = i.discounts.map((d) => ` ${euros(-d.saved)} ${d.label}`).join(",");
  const returned = i.amount < 0 ? " (given back)" : "";
  return `${i.name}: ${one ? "" : `${plain(i.amount)}${i.unit === "kg" ? " kg" : ""} × ${priceOf(i.price, i.unit)} = `}${euros(i.sum)}${off ? `,${off} → ${euros(i.sum - saved(i.discounts))}` : ""}${returned}`;
}

/** The same product at the same price on several lines is one line with a count. */
function merged(items: Item[]): Item[] {
  const lines: Item[] = [];
  for (const i of items) {
    const same = i.unit === "pcs" && !i.discounts.length && lines.find((l) => l.name === i.name && l.price === i.price && l.unit === "pcs" && !l.discounts.length && l.amount > 0 === i.amount > 0);
    if (same) [same.amount, same.sum] = [same.amount + i.amount, same.sum + i.sum];
    else lines.push({ ...i });
  }
  return lines;
}

function refunds(v: Visit): string[] {
  const all = v.source?.refunds ?? [];
  const shown = all.slice(0, 5).map((refund) => {
    const items = read({ kind: "lines", lines: refund.lines }, 0)?.items ?? [];
    const names = [...new Set(items.map((i) => i.name))];
    const sum = items.reduce((all, i) => all + Math.abs(i.sum - saved(i.discounts)), 0);
    return `Returned later${refund.at ? `, ${day(refund.at)}` : ""}: ${names.slice(0, 10).join(", ") || "something that wasn't understood"}${sum ? ` (${euros(sum)})` : ""}. Not taken off the total above.`;
  });
  return [...shown, left(all.length, shown.length, "returns", "They're in the Lidl Plus app.")].filter((l) => l !== undefined);
}

/** Question: how much is spent each month, and where? */
export function spending(visits: Visit[], period: string): string {
  if (!visits.length) return `No receipts ${period}.`;
  const [months, stores] = [new Map<string, Visit[]>(), new Map<string, Visit[]>()];
  for (const v of visits) {
    for (const [map, key] of [[months, v.at.slice(0, 7)], [stores, v.storeName]] as const) map.set(key, [...(map.get(key) ?? []), v]);
  }
  const line = (name: string, list: Visit[]) => `${name}: ${euros(total(list))}, ${some(list.length, "visit")}`;
  const [shownMonths, byTotal] = [[...months].slice(-24), [...stores].sort(([, a], [, b]) => total(b) - total(a))];
  const first = visits[0]?.at ?? "";
  const last = visits.at(-1)?.at ?? "";
  const returned = visits.filter((v) => v.source?.refunds?.length).length;
  return joined(
    `${euros(total(visits))} on ${some(visits.length, "receipt")} ${period}, ${euros(Math.round(total(visits) / visits.length))} a visit (${first.slice(0, 10)} to ${last.slice(0, 10)}).`,
    "By month:",
    ...shownMonths.map(([month, list]) => line(month + (month === today().slice(0, 7) ? " (so far)" : ""), list)),
    left(months.size, shownMonths.length, "earlier months", "Give a `to` date to see them."),
    "By store:",
    ...byTotal.slice(0, 8).map(([name, list]) => line(name, list)),
    left(byTotal.length, 8, "stores", "Give shorter dates to see fewer."),
    "This is what was paid, bottle deposits included.",
    returned > 0 && `${some(returned, "receipt")} had something returned later, which isn't taken off here.`,
  );
}

interface Product {
  name: string;
  unit: Item["unit"];
  times: number;
  amount: number;
  spent: number;
  buys: { at: string; price: number; paid: number; store: string }[];
}

/** One product is one name as printed: Lidl's numbers for an article differ between the kinds of receipt. */
function productsOf(visits: Visit[]): Product[] {
  const products = new Map<string, Product>();
  for (const v of visits) {
    const now = new Set<string>();
    for (const i of bought(v.receipt)) {
      const key = `${i.name.toLocaleLowerCase("fi")} ${i.unit}`;
      const p = products.get(key) ?? { name: i.name, unit: i.unit, times: 0, amount: 0, spent: 0, buys: [] };
      products.set(key, p);
      const paid = i.sum - saved(i.discounts);
      if (!now.has(key)) p.times++;
      now.add(key);
      p.amount += i.amount;
      p.spent += paid;
      p.buys.push({ at: v.at, price: i.price, paid: Math.round((paid * 1000) / i.amount), store: v.storeName });
    }
  }
  return [...products.values()];
}

/** All words must be in the name, in any order. */
const matching = (search: string | undefined) => {
  const words = (search ?? "").toLocaleLowerCase("fi").split(/\s+/).filter(Boolean);
  return ({ name }: { name: string }) => words.every((w) => name.toLocaleLowerCase("fi").includes(w));
};

/** Questions: what was bought, what's bought most often? */
export function products(visits: Visit[], options: { search?: string | undefined; sort: "times" | "spent"; limit: number }, period: string): string {
  const all = productsOf(visits).filter(matching(options.search));
  const about = `${options.search ? ` matching "${options.search}"` : ""} ${period}`;
  if (!all.length) return `No products${about}.`;
  all.sort((a, b) => b[options.sort] - a[options.sort] || b.spent - a.spent);
  const shown = all.slice(0, options.limit);
  const lines = shown.map((p) => {
    const days = p.times > 2 ? Math.round(daysBetween(p.buys[0]?.at ?? "", p.buys.at(-1)?.at ?? "") / (p.times - 1)) : 0;
    return `${p.name}: ${p.times}×, ${amountOf(p)}, ${euros(p.spent)}, last ${p.buys.at(-1)?.at.slice(0, 10)}${days ? `, about every ${days} days` : ""}`;
  });
  return joined(
    `${some(all.length, "product")}${about}, ${options.sort === "times" ? "most often bought" : "most money"} first (visits, amount, paid after discounts):`,
    ...lines,
    left(all.length, shown.length, "products", "Search for a name, or give a higher limit."),
  );
}

/** Question: has a product become more expensive? */
export function priceHistory(visits: Visit[], search: string, limit: number): string {
  const all = productsOf(visits).filter(matching(search));
  if (!all.length) return `No product matches "${search}" on the receipts. Names are as printed there, often shortened. lidl_products searches them.`;
  const exact = all.filter((p) => p.name.toLocaleLowerCase("fi") === search.trim().toLocaleLowerCase("fi"));
  const found = (exact.length ? exact : all).sort((a, b) => b.times - a.times);
  if (found.length > 1) {
    return joined(
      `${some(found.length, "product")} match "${search}". Shelf price, first to latest:`,
      ...found.slice(0, 10).map((p) => `${p.name}: ${change(p)}`),
      left(found.length, 10, "products", "Search with more of the name."),
      "For every change, ask with one full name.",
    );
  }
  const p = found[0] as Product;
  const changes = p.buys.filter((b, i) => b.price !== p.buys[i - 1]?.price);
  const shown = changes.slice(-limit);
  const cheaper = p.buys.filter((b) => b.paid < b.price);
  const lowest = cheaper.reduce<Product["buys"][number] | undefined>((min, b) => (min && min.paid <= b.paid ? min : b), undefined);
  return joined(
    `${p.name}: ${change(p)}`,
    `Bought on ${some(p.times, "visit")}. Shelf price before discounts, ${p.unit === "kg" ? "per kilo" : "each"}, whenever it was different from the time before:`,
    left(changes.length, shown.length, "earlier changes", "Give a higher limit."),
    ...shown.map((b) => `${b.at.slice(0, 10)}: ${priceOf(b.price, p.unit)}${b.store === p.buys[0]?.store ? "" : ` (${b.store})`}`),
    lowest && `Discounted ${cheaper.length}×, lowest ${priceOf(lowest.paid, p.unit)} on ${lowest.at.slice(0, 10)}.`,
    "A receipt doesn't show a change in package size.",
  );
}

function change(p: Product): string {
  const [first, last] = [p.buys[0], p.buys.at(-1)];
  if (!first || !last) return "";
  if (first === last) return `${priceOf(first.price, p.unit)} on ${first.at.slice(0, 10)}, bought once`;
  const percent = first.price ? Math.round(((last.price - first.price) / first.price) * 100) : 0;
  const how = last.price === first.price ? "the same" : `${percent > 0 ? "+" : ""}${percent} %`;
  return `${priceOf(first.price, p.unit)} (${first.at.slice(0, 10)}) → ${priceOf(last.price, p.unit)} (${last.at.slice(0, 10)}), ${how}`;
}

const nameOf = (u: Used): string => `${u.title}${u.discount ? `, ${u.discount}` : ""}`;
const same = (a: string, b: string): boolean => a.trim().toLocaleLowerCase("fi") === b.trim().toLocaleLowerCase("fi");

/**
 * Cents that a used coupon or offer saved, only where the receipt shows it: a
 * discount line has its words, or it's the only coupon and there's only one
 * line called a coupon. Receipts can have discounts that Lidl names nowhere.
 */
function amountFor(u: Used, v: Visit): number | undefined {
  const all = v.receipt && !v.receipt.missing ? everyDiscount(v.receipt) : [];
  const words = [u.title, u.discount, ...(u.more?.split("; ") ?? [])].filter((w) => w !== undefined);
  const alike = v.source?.used?.filter((other) => same(other.title, u.title)).length === 1 ? all.filter((d) => words.some((w) => same(w, d.label))) : [];
  if (alike.length) return saved(alike);
  const lines = all.filter((d) => isCoupon(d.label));
  const only = u.kind === "coupon" && lines.length === 1 && v.source?.used?.filter((other) => other.kind === "coupon").length === 1;
  return only ? saved(lines) : undefined;
}

/** Question: which coupons have there been, and what did they save? */
export function couponHistory(visits: Visit[], seen: SeenCoupon[], limit: number, period: string): string {
  const each = Math.ceil(limit / 2);
  const byCode = new Map(seen.flatMap((c) => c.codes.map((code) => [code, c] as const)));
  const used = new Set<SeenCoupon>(seen.filter((c) => c.redeemed));
  const redeemed = [...used];
  const named = new Map<string, { name: string; kind: Used["kind"]; times: number; clear: number; saved: number; last: string }>();
  const lines = new Map<string, { name: string; times: number; saved: number; last: string }>();
  let [plus, other] = [0, 0];
  for (const v of visits) {
    const last = v.at.slice(0, 10);
    for (const u of v.source?.used ?? []) {
      const name = `${nameOf(u)}${u.kind === "offer" ? " [offer]" : ""}`;
      const [n, amount] = [named.get(name) ?? { name, kind: u.kind, times: 0, clear: 0, saved: 0, last }, amountFor(u, v)];
      named.set(name, { ...n, times: n.times + 1, clear: n.clear + Number(amount !== undefined), saved: n.saved + (amount ?? 0), last });
      for (const c of seen) if (same(c.title, u.title)) used.add(c);
    }
    for (const [on, d] of [...(v.receipt?.items ?? []).flatMap((i) => i.discounts.map((d) => [i.name, d] as const)), ...(v.receipt?.discounts ?? []).map((d) => ["the whole receipt", d] as const)]) {
      if (d.plus) plus += d.saved;
      else other += d.saved;
      const coupon = d.promotion ? byCode.get(d.promotion) : undefined;
      if (coupon) used.add(coupon);
      if (!d.plus && !coupon) continue;
      const name = coupon ? `${coupon.title}, on ${on}` : `${on} (${d.label})`;
      const l = lines.get(name) ?? { name, times: 0, saved: 0, last };
      lines.set(name, { name, times: l.times + 1, saved: l.saved + d.saved, last });
    }
  }
  const names = [...named.values()].sort((a, b) => a.kind.localeCompare(b.kind) || b.last.localeCompare(a.last));
  const byMoney = [...lines.values()].sort((a, b) => b.saved - a.saved);
  const unused = seen.filter((c) => !used.has(c)).sort((a, b) => b.last.localeCompare(a.last));
  const since = seen.reduce((min, c) => (c.first < min ? c.first : min), today());
  const counted = visits.reduce((sum, v) => sum + (v.coupons ?? 0), 0);
  const uses = visits.reduce((sum, v) => sum + (v.source?.used?.filter((u) => u.kind === "coupon").length ?? 0), 0);
  return joined(
    `Lidl Plus discounts on receipts ${period}: ${euros(plus)} off. Other price cuts: ${euros(other)}.`,
    names.length > 0 && "Used, as the receipts name them, coupons before offers, newest first:",
    ...names.slice(0, each).map((u) => `${u.name}: ${u.times}×, last ${u.last}${u.clear === u.times ? `, ${euros(u.saved)} off` : ""}`),
    left(names.length, each, "coupons and offers", "Give shorter dates, or a higher limit."),
    byMoney.length > 0 && "The same savings by discount line, most money first:",
    ...byMoney.slice(0, each).map((l) => `${l.name}: ${euros(l.saved)}, ${l.times}×, last ${l.last}`),
    left(byMoney.length, each, "discount lines", "Give shorter dates, or a higher limit."),
    counted > uses && `Lidl counts ${counted} used coupons on these receipts, and names ${uses} of them here.`,
    redeemed.length > 0 && `Marked as used by Lidl: ${redeemed.slice(0, each).map((c) => c.title).join(", ")}`,
    seen.length > 0 && `Coupons seen in the app since ${since}, no use found: ${unused.length}`,
    ...unused.slice(0, each).map((c) => `${c.title}${c.discount ? `, ${c.discount}` : ""}: ${c.everActive ? "was active" : "never seen active"}, ${c.ends ? `valid to ${c.ends.slice(0, 10)}` : `last seen ${c.last}`}`),
    left(unused.length, each, "coupons", "Give a higher limit."),
    `Basis: the receipts. They don't say which discount line belongs to which name, so a name has an amount only where that's clear. Coupons are remembered only from ${seen.length ? since : "the first time this program sees them"} on, so earlier unused ones aren't known. This isn't a full history.`,
  );
}

/** Question: which coupons are there now? */
export function couponList(now: Coupon[], seen: SeenCoupon[], options: { search?: string | undefined; limit: number }): string {
  const number = new Map(seen.map((c) => [c.id, c.n]));
  const all = now.filter((c) => matching(options.search)({ name: `${c.title} ${c.discount ?? ""}` }));
  const about = options.search ? ` matching "${options.search}"` : "";
  if (!all.length) return `No coupons${about} right now.`;
  all.sort((a, b) => Number(b.active) - Number(a.active) || (a.ends ?? "9999").localeCompare(b.ends ?? "9999"));
  const shown = all.slice(0, options.limit);
  return joined(
    `${some(all.length, "coupon")}${about} now, ${all.filter((c) => c.active).length} active:`,
    ...shown.map((c) => couponLine(c, number.get(c.id))),
    left(all.length, shown.length, "coupons", "Search, or give a higher limit."),
  );
}

export function couponLine(c: Coupon, n: number | undefined): string {
  const notYet = c.starts && c.starts.slice(0, 10) > today() ? `from ${c.starts.slice(0, 10)} ` : "";
  return `#${n} ${c.active ? "ACTIVE " : ""}${c.title}${c.discount ? `, ${c.discount}` : ""}${c.ends ? ` (${notYet}until ${day(c.ends)})` : ""}${c.where ? ` [${c.where}]` : ""}`;
}

/** Question: what's on offer this week? */
export function offerList(all: Offer[], store: string, options: { search?: string | undefined; limit: number }): string {
  const now = all.filter((o) => !o.ends || o.ends.slice(0, 10) >= today());
  const found = now.filter((o) => matching(options.search)({ name: `${o.title} ${o.category ?? ""}` }));
  if (!found.length && options.search && now.length) {
    // "Not on offer" must not be read as "not sold": Lidl's app has no list of the whole range
    return `No offers matching "${options.search}" in ${store} now. This searched only the store's ${some(now.length, "current offer")}, not everything it sells: Lidl may well sell it at its normal price, and this server can't look that up. lidl_products tells whether the person has bought it. Names are in Finnish, so a shorter word may find more.`;
  }
  if (!found.length) return `Lidl lists no offers in ${store} now. That says nothing about what the store sells.`;
  const shown = found.slice(0, options.limit);
  const kinds = new Map<string, number>();
  for (const o of found) if (o.category) kinds.set(o.category, (kinds.get(o.category) ?? 0) + 1);
  return joined(
    `${some(found.length, "offer")}${options.search ? ` matching "${options.search}"` : ""} in ${store}:`,
    kinds.size > 1 && found.length > shown.length && `Categories: ${[...kinds].sort(([, a], [, b]) => b - a).slice(0, 12).map(([k, c]) => `${k} ${c}`).join(", ")}`,
    ...shown.map((o) => {
      const starts = o.starts && o.starts.slice(0, 10) > today() ? `from ${day(o.starts)} ` : "";
      const more = [o.before !== undefined && `was ${euros(o.before)}`, o.price !== undefined && o.saves].filter(Boolean).join(", ");
      return `${o.title}: ${o.price === undefined ? (o.saves ?? "price not given") : euros(o.price)}${more ? ` (${more})` : ""}${o.size ? `, ${o.size}` : ""}${o.ends ? `, ${starts}until ${day(o.ends)}` : ""}`;
    }),
    left(found.length, shown.length, "offers", "Search for a product or a category, or give a higher limit."),
  );
}
