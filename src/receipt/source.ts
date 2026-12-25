/**
 * What's kept of a receipt that Lidl sent: the lines of what was bought, as
 * printed, and the names of the coupons used. The rest of it (header, payment,
 * footer) has card, terminal and loyalty numbers. Only three things are taken
 * from there, by their exact form: the two totals of what was saved, and the
 * time. The lines are read again at every question (parse.ts), so when the
 * reading gets better, Lidl doesn't have to be asked again. When more is to be
 * kept, every receipt has to be fetched once more: see `correct` in store.ts.
 */
import { createHash } from "node:crypto";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { cents, daysBetween, localTime, plainMinus, storeTime } from "../units.js";
import { MONEY_AT_END } from "./parse.js";
import { SAVED_IN_ALL, SAVED_WITH_PLUS } from "./words.js";

export interface Line {
  text: string;
  /** The names Lidl gives the line, such as "article" or "discount" */
  kinds?: string[];
  /** What Lidl says about the article, as written on the receipt */
  article?: { id?: string; name?: string; quantity?: string; price?: string };
  /** A discount from a promotion: a code of its id, to compare with a coupon's. "" when it has an id that can't be compared */
  promotion?: string;
}

export interface JsonItem {
  name: string;
  id?: string;
  quantity?: string;
  weighed?: boolean;
  price?: string;
  sum?: string;
  discounts: { label: string; sum?: string }[];
  deposit?: { label?: string; quantity?: string; price?: string; sum?: string };
}

export interface Refund {
  at?: string;
  lines: Line[];
}

/** A coupon or an offer that Lidl names as used on the receipt. It doesn't say which line it's about. */
export interface Used {
  kind: "coupon" | "offer";
  title: string;
  /** "-20 %" and the like, in Lidl's words */
  discount?: string;
  more?: string;
}

export interface Source {
  /** Printed lines, a list of items, or neither was found */
  kind: "lines" | "items" | "unknown";
  lines?: Line[];
  items?: JsonItem[];
  /** Things from this receipt that were taken back later */
  refunds?: Refund[];
  used?: Used[];
  /** Cents that the receipt itself says were saved: in all, and with Lidl Plus */
  saved?: { all?: number; plus?: number };
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);

/** Text without anything that could be a card, terminal or loyalty number: eight digits or more, or some behind stars. */
export function safeText(value: unknown, most = 80): string {
  return String(value ?? "")
    .replace(/[*•]{2,}[ *•\d]*/g, "#")
    .replace(/(?<![\d.,])\d(?:[ -]?\d){7,}(?![\d.,]*\d)/g, "#")
    .replace(/[\t\r\n]/g, " ")
    // Kept as a sign that something was there: it could be a minus that got lost between two encodings
    .replace(/(?![\u0096\u0097])\p{Cc}/gu, "\ufffd")
    .slice(0, most);
}

/** A number as printed, or a text that is one. */
const number = (value: unknown): string | undefined => {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? plainMinus(value.trim()) : "";
  return /^-?\d[\d.,\s]{0,14}$/.test(text) ? text : undefined;
};
/** Seven digits for Lidl's own articles, up to fourteen for a barcode. */
const articleId = (value: unknown): string | undefined => (/^\d{1,14}$/.test(String(value ?? "").trim()) ? String(value).trim() : undefined);

/** The same code for a coupon and for a discount that names it. The id itself isn't kept: nobody knows whether it's personal. */
export const promotionCode = (id: string): string => createHash("sha256").update(id.trim().toUpperCase()).digest("base64url").slice(0, 12);

const LINE_ID = /^purchase_list_line_(\d{1,4})$/;

/** A piece of text, and the element with an id that it's in */
interface Piece {
  text: string;
  /** Which printed line of the page it's on */
  row: number;
  id: string;
  kinds: string[];
  data: Map<string, string>;
}

function piecesOf(html: string): Piece[] {
  const pieces: Piece[] = [];
  let row = 0;
  const walk = (node: DefaultTreeAdapterTypes.Node, around: Omit<Piece, "text" | "row">): void => {
    if (node.nodeName === "#text") {
      (node as DefaultTreeAdapterTypes.TextNode).value.split("\n").forEach((text, i) => {
        if (i) row++;
        if (text) pieces.push({ ...around, text, row });
      });
      return;
    }
    if (["br", "p", "div", "tr", "li"].includes(node.nodeName)) row++;
    const attributes = new Map(((node as DefaultTreeAdapterTypes.Element).attrs ?? []).map(({ name, value }) => [name, value]));
    const id = attributes.get("id");
    const mine =
      id === undefined
        ? around
        : {
            id,
            kinds: (attributes.get("class") ?? "").split(/\s+/).filter((kind) => /^[a-z][a-z_-]{1,24}$/i.test(kind)),
            data: new Map([...attributes].filter(([name]) => name.startsWith("data-"))),
          };
    for (const child of (node as DefaultTreeAdapterTypes.ParentNode).childNodes ?? []) walk(child, mine);
  };
  walk(parseFragment(html), { id: "", kinds: [], data: new Map() });
  return pieces;
}

/**
 * The printed lines of what was bought. One line can be in several elements,
 * such as its words, the space and its money. They have the same id in some
 * countries, and may have one each, so being on the same row counts too.
 */
export function printedLines(html: string): Line[] {
  const lines: { text: string; row: number; id: string; kinds: Set<string>; data: Map<string, string> }[] = [];
  for (const { text, row, id, kinds, data } of piecesOf(html)) {
    if (!LINE_ID.test(id)) continue;
    const before = lines.at(-1);
    if (before && (before.id === id || (before.row === row && !MONEY_AT_END.test(before.text)))) {
      // Two words of two elements aren't one word
      before.text += ` ${text}`;
      for (const kind of kinds) before.kinds.add(kind);
      for (const [name, value] of data) before.data.set(name, value);
    } else lines.push({ text, row, id, kinds: new Set(kinds), data: new Map(data) });
  }
  return lines.map(({ text, kinds, data }) => {
    const article = {
      ...(articleId(data.get("data-art-id")) && { id: articleId(data.get("data-art-id")) }),
      ...(data.get("data-art-description") && { name: safeText(data.get("data-art-description"), 60).trim() }),
      ...(number(data.get("data-art-quantity")) && { quantity: number(data.get("data-art-quantity")) }),
      ...(number(data.get("data-unit-price") ?? data.get("data-art-unit-price")) && { price: number(data.get("data-unit-price") ?? data.get("data-art-unit-price")) }),
    };
    const promotion = data.get("data-promotion-id");
    return {
      text: safeText(text.replace(/\s+$/, "")),
      ...(kinds.size && { kinds: [...kinds] }),
      ...((article.id || article.name) && { article }),
      ...(promotion !== undefined && { promotion: promotion.trim() ? promotionCode(promotion) : "" }),
    } as Line;
  });
}

/** What the rest of the receipt says about money saved, and nothing else of it. */
function printedSavings(html: string): NonNullable<Source["saved"]> {
  const rows = new Map<number, string>();
  for (const { text, row, id } of piecesOf(html)) if (!LINE_ID.test(id)) rows.set(row, `${rows.get(row) ?? ""} ${text}`);
  const found: NonNullable<Source["saved"]> = {};
  for (const text of rows.values()) {
    const [, before = "", , money] = MONEY_AT_END.exec(text) ?? [];
    const [label, sum] = [before.replace(/\s+/g, " ").trim(), cents(money)];
    if (sum === undefined) continue;
    if (SAVED_IN_ALL.test(label)) found.all ??= Math.abs(sum);
    else if (SAVED_WITH_PLUS.test(label)) found.plus ??= Math.abs(sum);
  }
  return found;
}

/** When the receipt says it was printed. It counts more than the time in Lidl's list. */
export function printedTime(ticket: unknown): string | undefined {
  const html = isObject(ticket) ? ticket["htmlPrintedReceipt"] : undefined;
  if (typeof html !== "string") return undefined;
  for (const { text, id, data } of piecesOf(html)) {
    const [time] = /\b\d{2}:\d{2}(?=\s*$)/.exec(text) ?? [];
    if (id.startsWith("receipt_data_line") && time) return localTime(`${data.get("data-date")}T${time}`);
  }
  return undefined;
}

/** The printed time, unless it's another day altogether. */
export const timeOf = (listed: string, printed: string | undefined): string => (printed && Math.abs(daysBetween(listed, printed)) <= 1 ? printed : listed);

/** The coupons and offers that Lidl names as used on this receipt. */
function usedOn(ticket: Json): Used[] {
  const words = (value: unknown): string => safeText(value ?? "", 80).replace(/\s+/g, " ").trim();
  const from = (list: unknown, kind: Used["kind"], titles: string[], discount: string, others: string[]): Used[] =>
    listOf(list).flatMap((entry) => {
      const [title = "", ...rest] = [...new Set([...titles, ...others].map((name) => words(entry[name])).filter(Boolean))];
      const off = words(entry[discount]);
      const more = rest.filter((text) => text !== off).join("; ");
      return title || off ? [{ kind, title: title || off, ...(title && off && off !== title && { discount: off }), ...(more && { more }) }] : [];
    });
  return [...from(ticket["couponsUsed"], "coupon", ["couponTitle", "title"], "discount", ["couponDescription"]), ...from(ticket["offersUsed"], "offer", ["offerTitle"], "", ["offerDescription"])];
}

function jsonItem(item: Json): JsonItem {
  const deposit = isObject(item["deposit"]) ? item["deposit"] : undefined;
  return {
    name: safeText(item["name"], 60).trim(),
    ...(articleId(item["codeInput"]) && { id: articleId(item["codeInput"]) }),
    ...(number(item["quantity"]) && { quantity: number(item["quantity"]) }),
    ...(item["isWeight"] === true && { weighed: true }),
    ...(number(item["currentUnitPrice"]) && { price: number(item["currentUnitPrice"]) }),
    ...(number(item["originalAmount"]) && { sum: number(item["originalAmount"]) }),
    discounts: listOf(item["discounts"]).map((d) => ({ label: safeText(d["description"], 60).trim(), ...(number(d["amount"]) && { sum: number(d["amount"]) }) })),
    ...(deposit && {
      deposit: {
        label: safeText(deposit["description"], 60).trim(),
        ...(number(deposit["quantity"]) && { quantity: number(deposit["quantity"]) }),
        ...(number(deposit["unitPrice"]) && { price: number(deposit["unitPrice"]) }),
        ...(number(deposit["amount"]) && { sum: number(deposit["amount"]) }),
      },
    }),
  } as JsonItem;
}

/** The part of Lidl's answer that may be kept. */
export function sourceOf(ticket: unknown): Source {
  if (!isObject(ticket)) return { kind: "unknown" };
  const refunds = listOf(ticket["returnedHtmlTickets"]).map((r) => ({
    ...(storeTime(r["date"]) && { at: storeTime(r["date"]) }),
    lines: typeof r["htmlPrintedReceipt"] === "string" ? printedLines(r["htmlPrintedReceipt"]) : [],
  })) as Refund[];
  const html = ticket["htmlPrintedReceipt"];
  const [used, saved] = [usedOn(ticket), typeof html === "string" ? printedSavings(html) : {}];
  const more = { ...(refunds.length && { refunds }), ...(used.length && { used }), ...(Object.keys(saved).length && { saved }) };
  const items = listOf(ticket["itemsLine"]);
  if (items.length) return { kind: "items", items: items.map(jsonItem), ...more };
  const lines = typeof html === "string" ? printedLines(html) : [];
  return lines.length ? { kind: "lines", lines, ...more } : { kind: "unknown", ...more };
}

/** The store a receipt names. */
export function storeOf(ticket: unknown): { code: string; name: string } | undefined {
  const store = isObject(ticket) && isObject(ticket["store"]) ? ticket["store"] : undefined;
  const code = typeof store?.["id"] === "string" || typeof store?.["id"] === "number" ? String(store["id"]) : "";
  const [name, town] = [store?.["name"], store?.["locality"]].map((v) => (typeof v === "string" ? safeText(v, 60).trim() : ""));
  if (!code || !(name || town)) return undefined;
  return { code: storeKey(code), name: name && town && !name.toLocaleLowerCase("fi").includes(town.toLocaleLowerCase("fi")) ? `${name}, ${town}` : name || town || "" };
}

/** "FI0123", "0123" and "123" are one store: the list of receipts and a receipt may write it differently. */
export const storeKey = (code: string): string => code.trim().toUpperCase().replace(/^FI/, "").replace(/^0+(?=\d)/, "");

/** Which row it is, for one that isn't understood: its id, or else a code of all that it says. */
export const rowId = (row: unknown): string =>
  isObject(row) && (typeof row["id"] === "string" || typeof row["id"] === "number") ? String(row["id"]) : createHash("sha256").update(JSON.stringify(row)).digest("base64url");

/** One row of Lidl's list of receipts. */
export function summaryOf(row: unknown): { id: string; at: string; total: number; store: string; coupons: number | null } | undefined {
  if (!isObject(row)) return undefined;
  const [id, at, total] = [row["id"], storeTime(row["date"]), cents(row["totalAmount"])];
  if ((typeof id !== "string" && typeof id !== "number") || !at || total === undefined) return undefined;
  const code = row["storeCode"] ?? (isObject(row["store"]) ? row["store"]["id"] : undefined);
  const used = row["couponsUsedCount"];
  return { id: String(id), at, total, store: storeKey(String(code ?? "?")), coupons: typeof used === "number" ? used : null };
}
