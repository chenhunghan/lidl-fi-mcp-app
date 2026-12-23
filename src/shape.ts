/**
 * What an answer from Lidl looks like, without what it says. It's meant to be
 * shown to someone who helps with this program, so a name, a product, an amount
 * or an id must never come through, not even as the name of a field.
 */
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";

/** Words that may come through: Lidl's own names for fields, and nothing that says something about a person. */
const FIELDS = new Set(
  `a accessibility account activated activatable activation active address all allowed alt alternative amount and api app apologize apologise applied apply art article articles assignable at authorization available availability back background badge banner bar barcode base before begin
  bold bonus bottle box brand button by campaign can cancelled card cards cash category center change channel charge city class code codes collecting color conditions content count counter country coupon coupons created
  css currency currencies current customer data date dates day days default deletable deposit deposits desc description detail details digital disabled discount discounts display displayed document duration element email employee enabled end ends
  end error eur exempt expiration expired extra favorite favourite fee feedback field fields filter first flag font footer for format free from full gift group has header height hidden highlight home html icon id ids image images in index info information
  input invoice invoices is item items key kind label language large last layout left legal line lines link list local locale locality location logo loyalty main manual max merchant message min minimum mode model monthly my nearby month more name native new next no not note notes
  number numeric of offer offers old on online only open operator others order original other out package packaging page paid part partner payment payments pdf per percent percentage period personal phone picture plus point points position postal
  pre price prices primary print printed product products program promotion promotions provider purchase quantity rate rating reason receipt receipts redeem redeemed redemption reduced ref reference refund region related return returned returns
  reward right round rounding sale save saved saving savings scanned scans secondary selected scan scratch section sections sequence set shop short show signature size small sort source special standard start starts state status step stock store stores strikethrough string style
  sub subtitle subtotal success sum summary survey symbol table tag tags tax taxes template tender terminal terms text ticket tickets till time times title to top total totals transaction trigger type types unit units until update updated url use used utc
  user valid vendor validity value values vat version view voucher warning week weekly weight width with workstation x y year zip zone
  countryCode eci lidl fi`
    .toLowerCase()
    .split(/\s+/),
);

/** Words on a Finnish receipt that say what a line is. Kept as they are, in whole words; everything else is masked. */
const LABELS = new Set(
  `yhteensä summa välisumma loppusumma alv vero verot veroton verollinen verokanta netto brutto pantti pantit pullopantti tölkkipantti pullonpalautus pullopalautus pullokuitti palautus palautukset
  palautettu hyvitys hyvitykset alennus alennukset kuponki kupongit bonus bonukset bonuskuponki etu edut säästö säästöt säästit tarjous hinnanalennus lidl plus kortti korttimaksu pankkikortti luottokortti lahjakortti käteinen takaisin vaihtoraha pyöristys
  maksu maksettu maksutapa maksutapahtuma kuitti kuittinro kpl kg eur euro euroa kassa myyjä asiakas päivä päivämäärä aika klo tuote tuotteet hinta määrä yksikköhinta kappalehinta kilohinta kopio debit credit contactless lähimaksu total sum tax pant
  yhteensa saastit poistettu mitätöity peruttu korjaus muovikassi kiitos tervetuloa`.split(/\s+/),
);
/** Ends of compounds that are kept, since Finnish writes them together: "xxxxxpantti" */
const ENDS = /(pantti|pantit|alennus|palautus|kuponki|hyvitys|maksu|kuitti|bonus|summa)$/i;

const known = (word: string): boolean => FIELDS.has(word.toLowerCase());

/** "htmlPrintedReceipt" as it is, "purchase_list_line_12" as "purchase_list_line_?", "Virtanen" as "?". */
export function safeName(name: string): string {
  if (!/^[A-Za-z_][\w:-]*$/.test(name)) return "?";
  return name.replace(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g, (word) => (known(word) ? word : "?")).replace(/\?[?]*/g, "?");
}

/** Signs that can't be somebody's letter or digit. Not among them: circled letters, pictures, and the invisible tags that spell words. */
const SIGN = /(?![\u{e0000}-\u{e0fff}])[\p{P}\p{Sm}\p{Sc}\p{Sk}\p{Cc}\p{Cf}\ufffd\u2500-\u259f]/u;
/** "<U+2212>" for a sign that isn't on the usual list, so that a reader of the receipt can be told about it */
const codeOf = (sign: string): string => (SIGN.test(sign) ? `<U+${(sign.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}>` : "?");

/** "Kahvi 2,49 B" as "Xxxxx 0,00 X"; words that say what a line is stay. */
export function masked(text: string, labels = true): string {
  const cover = (s: string) => s.replace(/[^]/gu, (c) => (/\p{N}/u.test(c) ? "0" : /\p{Lu}/u.test(c) ? "X" : "x"));
  return text
    .replace(/[\p{L}\p{M}\p{N}]+/gu, (word) => {
      if (labels && LABELS.has(word.toLocaleLowerCase("fi"))) return word;
      const end = labels ? ENDS.exec(word) : null;
      return end ? cover(word.slice(0, end.index)) + end[0] : cover(word);
    })
    .replace(/[\t\r]/g, " ")
    .replace(/([^\sXx0A-Za-zÅÄÖåäö.,:;*+\-/%()€&=×#[\]"'_|!?<>])\1*/gu, (run, sign: string) => {
      const count = run.length / sign.length;
      return `${codeOf(sign)}${count > 1 ? `×${count}` : ""}`;
    });
}

interface Shape {
  kinds: Set<string>;
  objects: number;
  fields: Map<string, { shape: Shape; times: number }>;
  lengths: number[];
  items: Shape | undefined;
}
const empty = (): Shape => ({ kinds: new Set(), objects: 0, fields: new Map(), lengths: [], items: undefined });

/** Fields whose value names a kind of thing. In any other, even a harmless word could be somebody's name. */
const NAMES_A_KIND = /(type|status|channel|currency|language|category|unit)$/i;

function kindOf(value: unknown, key = "", parent = ""): string {
  if (typeof value === "boolean") return "yes/no";
  if (typeof value === "number") return Number.isInteger(value) ? "whole number" : `number with ${String(value).split(".")[1]?.length ?? 0} decimals`;
  if (typeof value !== "string") return "nothing";
  if (!value.trim()) return "empty text";
  if (/^\d{4}-\d{2}-\d{2}[\dT:.Z+ -]*$/.test(value)) return `date "${masked(value.replace(/\.\d+/, ".0"), false)}"`;
  if (/^\d{5,}$/.test(value)) return `text of ${value.length} digits`;
  if (/^-?\d{1,9}([.,]\d{1,4})?$/.test(value)) return `text "${masked(value.replace(/^(-?)\d+/, "$10"), false)}"`;
  if (/<[a-z][^>]*>/i.test(value)) return "text: HTML";
  const namesKind = NAMES_A_KIND.test(key) || (key === "name" && parent === "sections");
  if (namesKind && value.length <= 40) return /^[A-Za-z_]{3,}$/.test(value) && !safeName(value).includes("?") ? `"${value}"` : `text "${masked(value, false)}"`;
  // How a store's or a receipt's id is built, such as "XX0000"
  if (/(id|code|key)$/i.test(key) && value.length <= 40) return /^language/i.test(key) && /^[a-z]{2}(-[A-Z]{2})?$/.test(value) ? `"${value}"` : `text "${masked(value, false)}"`;
  return value.length > 100 ? "long text" : "text";
}

function add(shape: Shape, value: unknown, key = "", parent = ""): void {
  if (Array.isArray(value)) {
    shape.lengths.push(value.length);
    shape.items ??= empty();
    for (const item of value) add(shape.items, item, key, parent);
  } else if (typeof value === "object" && value !== null) {
    shape.objects++;
    for (const [own, field] of Object.entries(value)) {
      const name = safeName(own);
      const before = shape.fields.get(name) ?? { shape: empty(), times: 0 };
      before.times++;
      add(before.shape, field, own, key);
      shape.fields.set(name, before);
    }
  } else shape.kinds.add(kindOf(value, key, parent));
}

function print(shape: Shape, indent: string, lines: string[]): string {
  const kinds = [...shape.kinds].sort();
  const parts = kinds.length > 8 ? [...kinds.slice(0, 8), "…"] : kinds;
  if (shape.lengths.length) {
    const inner = shape.items ?? empty();
    const count = shape.lengths.length === 1 ? String(shape.lengths[0]) : `${Math.min(...shape.lengths)} to ${Math.max(...shape.lengths)}`;
    parts.push(`list of ${count}${inner.kinds.size || inner.objects || inner.lengths.length ? `: ${print(inner, indent, lines)}` : ""}`);
  }
  if (shape.objects) {
    parts.push(`fields${shape.objects > 1 ? ` (in ${shape.objects})` : ""}`);
    for (const [name, { shape: field, times }] of shape.fields) {
      const at = lines.push("") - 1;
      lines[at] = `${indent}${name}${times === shape.objects ? "" : ` (${times} times)`}: ${print(field, `${indent}  `, lines)}`;
    }
  }
  return parts.join(" or ") || "nothing";
}

/** Names of fields, kinds of values and how many. */
export function shapeOf(value: unknown): string[] {
  const shape = empty();
  add(shape, value);
  const lines: string[] = [];
  const top = print(shape, "    ", lines);
  return [`  ${top}`, ...lines];
}

const TAGS = new Set("a b body center code div em font h1 h2 h3 h4 hr html i img li ol p pre section small span strong table tbody td tfoot th thead tr tt u ul".split(" "));

/**
 * A printed receipt, line by line, masked. Each piece of a line is marked with a
 * letter for the kind of element it's in, and the kinds are listed at the end.
 */
export function layoutOf(html: string, most = 150): string[] {
  const kinds = new Map<string, string>();
  const lines: string[] = [""];
  const letter = (kind: string): string => {
    if (!kinds.has(kind)) kinds.set(kind, kinds.size < 26 ? String.fromCharCode(97 + kinds.size) : `z${kinds.size}`);
    return kinds.get(kind) ?? "";
  };
  const walk = (node: DefaultTreeAdapterTypes.Node, kind: string): void => {
    if (node.nodeName === "#text") {
      (node as DefaultTreeAdapterTypes.TextNode).value.split("\n").forEach((piece, i) => {
        if (i) lines.push("");
        if (piece.trim()) lines[lines.length - 1] += `${letter(kind)}|${masked(piece)}|`;
      });
      return;
    }
    if (["style", "script", "#comment", "head"].includes(node.nodeName)) return;
    if (["br", "p", "div", "tr", "li"].includes(node.nodeName)) lines.push("");
    const element = node as DefaultTreeAdapterTypes.Element;
    const mine = (element.attrs ?? []).map(({ name, value }) => (name === "class" ? value.split(/\s+/).map((c) => `.${safeName(c)}`).join("") : name === "id" ? `#${safeName(value)}` : `${safeName(name)}=${kindOf(value)}`));
    const own = node.nodeName.startsWith("#") ? kind : `${TAGS.has(node.nodeName) ? node.nodeName : "?"}${mine.length ? ` ${mine.join(" ")}` : ""}`;
    for (const child of (node as DefaultTreeAdapterTypes.ParentNode).childNodes ?? []) walk(child, own);
  };
  walk(parseFragment(html), "no element");
  const filled = lines.filter(Boolean);
  return [
    ...filled.slice(0, most).map((l) => `    ${l}`),
    ...(filled.length > most ? [`    … ${filled.length - most} more lines`] : []),
    "    Kinds of element:",
    ...[...kinds].slice(0, 60).map(([kind, name]) => `    ${name} = ${kind}`),
  ];
}
