/**
 * Reads the kept lines of a receipt. It goes by how they're built, not by
 * their words. The rules for printed lines (a weighed article's second line, a
 * discount belongs to the article above, a deposit that's given back stands
 * alone) follow erwindamsma/lidl-receipts-analyser (MIT, see
 * THIRD_PARTY_NOTICES.txt), which checked them on 718 Dutch receipts.
 */
import { cents, MINUS, plainMinus, thousandths } from "../units.js";
import type { JsonItem, Line, Source } from "./source.js";
import { isDeposit, isForAll, isLidlPlus, isSum } from "./words.js";

export interface Discount {
  label: string;
  /** Cents saved */
  saved: number;
  /** From Lidl Plus, by its name or because it names a promotion */
  plus: boolean;
  /** Code of the promotion's id, when the receipt has one */
  promotion?: string;
}

export interface Item {
  /** `other` is a line that takes off or adds money without being an article or a known discount */
  kind: "product" | "deposit" | "other";
  name: string;
  id?: string;
  /** Pieces times 1000, or grams; below zero when it was given back */
  amount: number;
  unit: "pcs" | "kg";
  /** Cents for a piece or a kilo, before discounts */
  price: number;
  /** Cents for the line, before discounts */
  sum: number;
  discounts: Discount[];
}

export interface Receipt {
  items: Item[];
  /** Taken off the whole receipt */
  discounts: Discount[];
  /** Cents that the lines are short of the total: 0 when they add up */
  missing: number;
}

/** "Bananen   1,10 B": what's before the money at the end of a line, the sign right in front of it, and the money */
export const MONEY_AT_END = /^(.*?)(?<![\d.,])([^\s\p{L}\p{M}\p{N}.,]?)((?:\d{1,3}(?:\.\d{3})+|\d+)[.,]\d{2}\p{Pd}?)\s*(?:€|[A-Z])?\s*$/su;
/** Signs in front of money that don't change it */
const NO_CHANGE = /[+*×@=:/(€$£"']/;
/** A line of dashes, before a sum */
const RULE = /^\s*[\p{Pd}\u2212\u2500-\u257f=_]{4,}\s*$/u;
/**
 * What a sign that nobody knows means, for a discount or another line without
 * an article, and for an article. The first that gives the receipt's total
 * counts; if none does, the first, and the answer says that it doesn't add up.
 */
const GUESSES = [
  { other: -1, article: 1 },
  { other: -1, article: -1 },
  { other: 1, article: 1 },
] as const;
/** "  0,792 kg x 1,39 EUR/kg", "N 0,922 kg x 22,90": how much of the article above */
const HOW_MUCH = /^\s*(?:N\s+)?(-?\d[\d.,]*)\s*(\p{L}{1,4})?\.?\s*[x×*]\s*(\d[\d.,]*)/u;
/** "Grytbitar  79,90 x  2" and "Woda 1.5l  6 * 3.29", without the sum */
const COUNT_AT_END = /^(.*?\S)\s+(\d[\d.,]*)\s*(kg)?\s*[x×*]\s*(\d[\d.,]*)\s*$/is;

const tidy = (s: string): string => s.replace(/\s+/g, " ").trim();
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1;
const each = (sum: number, amount: number): number => (amount ? Math.round((sum * 1000) / amount) : sum);

export function read(source: Source, total: number): Receipt | undefined {
  const receipt = source.kind === "lines" ? readWithSigns(source.lines ?? [], total) : source.kind === "items" ? readItems(source.items ?? []) : undefined;
  if (!receipt?.items.length) return undefined;
  // An offer such as "2 kpl 3 eurolla" names a promotion too. The receipt's own total for Lidl Plus says whether it's one of its discounts
  const all = everyDiscount(receipt);
  const plus = source.saved && (source.saved.plus ?? 0);
  if (plus !== undefined && saved(all.filter((d) => isLidlPlus(d.label))) === plus) for (const d of all) d.plus = isLidlPlus(d.label);
  return { ...receipt, missing: total - sumOf(receipt) };
}

export const everyDiscount = (r: Lines): Discount[] => [...r.items.flatMap((i) => i.discounts), ...r.discounts];
export const saved = (discounts: Discount[]): number => discounts.reduce((sum, d) => sum + d.saved, 0);
export const sumOf = (r: Pick<Receipt, "items" | "discounts">): number => r.items.reduce((sum, i) => sum + i.sum - saved(i.discounts), 0) - saved(r.discounts);

type Lines = Pick<Receipt, "items" | "discounts">;

function readWithSigns(lines: Line[], total: number): Lines {
  const first = readLines(lines, GUESSES[0]);
  if (sumOf(first) === total) return first;
  for (const guess of GUESSES.slice(1)) {
    const other = readLines(lines, guess);
    if (sumOf(other) === total) return other;
  }
  return first;
}

function readLines(lines: Line[], guess: (typeof GUESSES)[number]): Lines {
  const items: Item[] = [];
  const discounts: Discount[] = [];
  /** What a following line can say more about */
  let above: Item | undefined;
  let afterRule = false;

  for (const { text, kinds = [], article, promotion } of lines) {
    if (!text.trim() || kinds.includes("currency")) continue;
    const ruled = afterRule;
    afterRule = RULE.test(text);
    if (afterRule) continue;
    const isDiscountLine = kinds.includes("discount") || promotion !== undefined;
    const more = isDiscountLine ? null : HOW_MUCH.exec(plainMinus(text));
    if (more) {
      if (above) addAmount(above, more);
      continue;
    }
    const [, before = "", sign = "", money] = MONEY_AT_END.exec(text) ?? [];
    const amount = cents(money);
    if (amount === undefined) {
      if (article && above && /\bkg\b/i.test(text)) above.unit = "kg";
      continue;
    }
    const label = tidy(before);
    // A discount without any sign is as unclear as one with a sign that nobody knows
    const unclear = sign ? !MINUS.test(sign) && !NO_CHANGE.test(sign) : isDiscountLine && amount > 0;
    const sum = MINUS.test(sign) ? -amount : unclear ? amount * (article ? guess.article : guess.other) : amount;

    // Not something bought, but the sum so far. What's taken off after it is for everything above
    if (!article && !isDiscountLine && (isSum(label) || (ruled && sum === sumOf({ items, discounts })))) {
      above = undefined;
      continue;
    }

    if (article) {
      above = articleItem(article, label, sum);
      items.push(above);
      continue;
    }
    const isDiscount = isDiscountLine || (sum < 0 && !kinds.length && !isDeposit(label));
    if (isDiscount) {
      const discount: Discount = { label, saved: -sum, plus: promotion !== undefined || isLidlPlus(label), ...(promotion && { promotion }) };
      // More off than the article cost: it can't be only for that one
      const fits = above?.kind === "product" && above.sum - saved(above.discounts) >= discount.saved && !isForAll(label);
      if (fits) above?.discounts.push(discount);
      else discounts.push(discount);
      continue;
    }
    // Something without Lidl's data about it: a deposit, or an article in countries that send less
    const count = COUNT_AT_END.exec(before);
    const kind = isDeposit(label) ? "deposit" : sum < 0 ? "other" : "product";
    const item: Item = { kind, name: label, amount: sum < 0 ? -1000 : 1000, unit: "pcs", price: Math.abs(sum), sum, discounts: [] };
    if (count) {
      item.name = tidy(count[1] ?? "");
      if (count[3]) item.unit = "kg";
      setAmount(item, count[2], count[4]);
    }
    items.push(item);
    above = kind === "product" ? item : undefined;
  }
  return { items, discounts };
}

function articleItem(article: NonNullable<Line["article"]>, label: string, sum: number): Item {
  const count = COUNT_AT_END.exec(label);
  let name = tidy(article.name ?? count?.[1] ?? label);
  // Things that aren't food are printed as "Bandschuurmachine-0502092"
  if (article.id && name.endsWith(`-${article.id}`)) name = name.slice(0, -article.id.length - 1);
  const amount = Math.abs(thousandths(article.quantity) ?? 1000) * (sum < 0 ? -1 : 1);
  return {
    kind: isDeposit(name) ? "deposit" : "product",
    name,
    ...(article.id && { id: article.id }),
    amount,
    unit: amount % 1000 ? "kg" : "pcs",
    price: cents(article.price) ?? each(sum, amount),
    sum,
    discounts: [],
  };
}

/** "6 * 3.29" or "79,90 x 2": both orders are used, so the one that gives the sum counts. */
function setAmount(item: Item, first: string | undefined, second: string | undefined): void {
  for (const [amount, price] of [[thousandths(first), cents(second)], [thousandths(second), cents(first)]] as const) {
    if (!amount || price === undefined || !near(Math.round((amount * price) / 1000), Math.abs(item.sum))) continue;
    item.amount = item.sum < 0 ? -amount : amount;
    item.price = price;
    return;
  }
}

function addAmount(item: Item, [, first, unit, second]: RegExpExecArray): void {
  if (unit?.toLowerCase() === "kg") item.unit = "kg";
  setAmount(item, first, second);
}

function readItems(list: JsonItem[]): Pick<Receipt, "items" | "discounts"> {
  const items: Item[] = [];
  for (const i of list) {
    const amount = thousandths(i.quantity) || 1000;
    const price = cents(i.price);
    const sum = cents(i.sum) ?? (price === undefined ? undefined : Math.round((price * amount) / 1000));
    // Left out, the lines don't add up, and the answer says so
    if (sum === undefined) continue;
    items.push({
      kind: isDeposit(i.name) ? "deposit" : "product",
      name: i.name,
      ...(i.id && { id: i.id }),
      amount: sum < 0 ? -Math.abs(amount) : amount,
      unit: i.weighed || amount % 1000 ? "kg" : "pcs",
      price: price ?? each(sum, amount),
      sum,
      // Written without a minus in this kind of receipt
      discounts: i.discounts.flatMap((d) => (cents(d.sum) ? [{ label: d.label, saved: Math.abs(cents(d.sum) ?? 0), plus: isLidlPlus(d.label) }] : [])),
    });
    const deposit = cents(i.deposit?.sum);
    if (deposit) {
      const count = thousandths(i.deposit?.quantity) || 1000;
      items.push({ kind: "deposit", name: i.deposit?.label || "Deposit", amount: count, unit: "pcs", price: cents(i.deposit?.price) ?? each(deposit, count), sum: deposit, discounts: [] });
    }
  }
  return { items, discounts: [] };
}
