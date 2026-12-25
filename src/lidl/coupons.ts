/** Reads Lidl's coupons, offers and home store. A field that isn't there is left out, never made up. */
import { promotionCode, safeText } from "../receipt/source.js";
import type { Coupon } from "../store.js";
import { Unexpected } from "../tell.js";
import { cents, localTime, storeTime } from "../units.js";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const part = (value: unknown, key: string): Json => (isObject(value) && isObject(value[key]) ? value[key] : {});
const text = (value: unknown, most = 120): string | undefined => {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  return plainText(String(value)).slice(0, most).trim() || undefined;
};
const plainText = (html: string): string =>
  html
    .replace(/<(br|\/p|\/li|\/div)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();

/** Lidl's names for the parts of its list; only what a person needs to know about where a coupon works. */
const WHERE: Record<string, string> = { OnlineShop: "online shop", OtherStores: "other stores" };

/** `odd`: how many coupons, or whole sections of them, weren't understood */
export function readCoupons(answer: unknown): { coupons: Coupon[]; odd: number } {
  const sections = isObject(answer) ? answer["sections"] : undefined;
  if (!Array.isArray(sections)) throw new Unexpected("a list of coupons without sections");
  const coupons = new Map<string, Coupon>();
  let odd = 0;
  for (const section of sections) {
    const list = isObject(section) ? (section["promotions"] === null ? [] : section["promotions"]) : undefined;
    if (!Array.isArray(list)) {
      odd++;
      continue;
    }
    for (const p of list) {
      const [id, title] = [text(isObject(p) ? p["id"] : undefined), text(isObject(p) ? p["title"] : undefined)];
      const active = isObject(p) ? (p["isActivated"] ?? undefined) : undefined;
      if (!isObject(p) || !id || !title || (active !== undefined && typeof active !== "boolean")) {
        odd++;
        continue;
      }
      const promotion = text(p["promotionId"]);
      coupons.set(id, {
        id,
        title,
        discount: [text(part(p, "discount")["title"], 60), text(part(p, "discount")["description"], 80)].filter(Boolean).join(" ") || undefined,
        starts: localTime(part(p, "validity")["start"]),
        ends: localTime(part(p, "validity")["end"]),
        where: WHERE[String(isObject(section) ? section["name"] : "")],
        active: active === true,
        ...(active === undefined && { unsaid: true as const }),
        ...(p["isRedeemed"] === true && { redeemed: true }),
        codes: [...new Set([id, ...(promotion ? [promotion] : [])].map(promotionCode))],
      });
    }
  }
  if (odd && !coupons.size) throw new Unexpected("coupons in a form that isn't known");
  return { coupons: [...coupons.values()], odd };
}

/** Whether a coupon's own answer says that it has been used. */
export const isRedeemed = (answer: unknown): boolean => isObject(answer) && answer["isRedeemed"] === true;

/**
 * A coupon's conditions. Which of its texts matter isn't known, so it gives all
 * of them, except addresses, ids and numbers.
 */
export function readConditions(answer: unknown): string {
  const found = new Set<string>();
  const walk = (value: unknown, key: string): void => {
    if (Array.isArray(value)) for (const v of value) walk(v, key);
    else if (isObject(value)) for (const [k, v] of Object.entries(value)) walk(v, k);
    else if (typeof value === "string" && !/(id|url|link|image|code|token|colou?r|type|date|start|end)s?$/i.test(key) && !/^(https?:|#)|^[\w-]+$/.test(value)) {
      const said = plainText(value);
      if (said) found.add(said);
    }
  };
  walk(answer, "");
  return [...found].join("\n");
}

export interface Offer {
  title: string;
  /** Cents */
  price?: number | undefined;
  before?: number | undefined;
  /** "-25 %", "1+1" and the like, as Lidl writes it */
  saves?: string | undefined;
  size?: string | undefined;
  category?: string | undefined;
  starts?: string | undefined;
  ends?: string | undefined;
}

export function readOffers(answer: unknown): Offer[] {
  const list = isObject(answer) ? answer["offers"] : undefined;
  if (!Array.isArray(list)) throw new Unexpected("offers without a list");
  const offers = list.flatMap((o): Offer[] => {
    const title = isObject(o) ? text(o["title"], 80) : undefined;
    if (!isObject(o) || !title) return [];
    const box = part(o, "priceBox");
    const brand = text(o["brand"], 40);
    return [
      {
        title: brand && !title.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${title}` : title,
        ...priceOf(box, o["offerType"]),
        size: [text(o["packaging"], 60), text(o["pricePerUnit"], 60)].filter(Boolean).join(", ") || undefined,
        category: text(o["category"], 40),
        starts: timeIn(o, "startValidityDate"),
        ends: timeIn(o, "endValidityDate"),
      },
    ];
  });
  if (list.length && !offers.length) throw new Unexpected("offers without titles");
  return offers;
}

/** Offers have each time twice: `…UTC`, and the store's own. Followed arredocana/lidl-plus-mcp. */
const timeIn = (offer: Json, field: string): string | undefined => localTime(offer[`${field}UTC`]) ?? storeTime(offer[field]);

/**
 * The large print is the price, and the small one the price before, when it's
 * struck through. Only one kind of offer has a price there, so for the others
 * it gives Lidl's words. Followed arredocana/lidl-plus-mcp.
 */
function priceOf(box: Json, kind: unknown): Pick<Offer, "price" | "before" | "saves"> {
  const price = kind === undefined || kind === "StoreSpecialPriceDiscount" ? cents(box["largePartNumeric"] ?? box["largePartString"]) : undefined;
  const message = text(box["discountMessage"], 40);
  if (price === undefined) return { saves: [text(box["largePartString"], 40), message].filter(Boolean).join(" ") || undefined };
  return { price, before: box["strikethrough"] ? cents(box["smallPartNumeric"] ?? box["smallPartString"]) : undefined, saves: message };
}

/** The code of the store the person chose in the app; undefined when they haven't. */
export function readHomeStore(answer: unknown): string | undefined {
  const first: unknown = Array.isArray(answer) ? answer[0] : answer;
  if (first === null || first === undefined) return undefined;
  const key = isObject(first) ? (first["storeKey"] ?? first["storeCode"] ?? first["id"]) : first;
  const code = safeText(key, 20).trim();
  return /^[A-Z]{0,2}\d{1,8}$/i.test(code) ? code.toUpperCase() : undefined;
}
