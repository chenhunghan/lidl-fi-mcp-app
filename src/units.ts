/** Money in cents, amounts in thousandths (grams, or pieces times 1000), days and times in Finland. Never a fraction. */

/** Everything that's printed for a minus: hyphens and dashes, a soft hyphen, and a dash that was lost between two encodings (U+0096). */
export const MINUS = /[\p{Pd}\u2212\u00ad\u02d7\u2043\u207b\u208b\u0096\u0097]/u;
const EVERY_MINUS = new RegExp(MINUS, "gu");
export const plainMinus = (text: string): string => text.replace(EVERY_MINUS, "-");

/** "2,19", "-0,21", "0,21-", "1.234,56", "1 234,56" and 2.19 as cents. A lone dot before three digits separates thousands. */
export function cents(value: unknown): number | undefined {
  return scaled(value, 2, true);
}

/** "0,792" and "2" as thousandths. A dot is always a decimal point here: a weight has three decimals. */
export function thousandths(value: unknown): number | undefined {
  return scaled(value, 3, false);
}

function scaled(value: unknown, decimals: number, grouped: boolean): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(Number((value * 10 ** decimals).toFixed(4))) : undefined;
  if (typeof value !== "string") return undefined;
  let text = plainMinus(value.replace(/[\s\u00a0\u202f€]|EUR/gi, ""));
  const negative = text.startsWith("-") || text.endsWith("-");
  text = text.replace(/^-|-$/g, "");
  if (!/^\d[\d.,]*$/.test(text)) return undefined;
  const last = Math.max(text.lastIndexOf(","), text.lastIndexOf("."));
  let [whole, rest] = last < 0 ? [text, ""] : [text.slice(0, last), text.slice(last + 1)];
  if (grouped && rest.length === 3 && text[last] === "." && !text.includes(",")) [whole, rest] = [whole + rest, ""];
  if (rest.length > decimals) return undefined;
  whole = whole.replace(/[.,]/g, "");
  const number = Math.round(Number(`${whole}${rest.padEnd(6, "0")}`) / 10 ** (6 - decimals));
  return negative ? -number || 0 : number;
}

/** 1234 as "12.34 €" */
export function euros(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")} €`;
}

/** 792 as "0.792", 2000 as "2" */
export const plain = (amount: number): string => String(amount / 1000);

const HELSINKI = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Helsinki", dateStyle: "short", timeStyle: "short" });

/** A moment as "2026-12-23 17:05" in Finland. */
export const inFinland = (at: Date | number): string => HELSINKI.format(at);
export const today = (): string => inFinland(Date.now()).slice(0, 10);

/** Lidl's time as "2026-12-23 17:05" in Finland. One without a zone is taken as the store's own time, which is Finland's. */
export function localTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(value.trim());
  if (!m || Number.isNaN(Date.parse(m[1] ?? ""))) return undefined;
  if (m[3]) {
    const at = Date.parse(value.trim().replace(" ", "T"));
    return Number.isNaN(at) ? undefined : inFinland(at);
  }
  return `${m[1]} ${m[2] ?? "00:00"}`;
}

/** Lidl's list of receipts and its offers have the store's own time, marked as if it were UTC ("+00:00"). It's read as it stands. */
export const storeTime = (value: unknown): string | undefined => (typeof value === "string" ? localTime(value.trim().replace(/(?<=:\d{2}(\.\d+)?)\s*(Z|[+-]\d{2}:?\d{2})$/, "")) : undefined);

/** Undoes localTime: "2025-12-19 17:02" in Finland is 15:02 in UTC. */
export function utcTime(at: string): string {
  const clock = Date.parse(`${at.replace(" ", "T")}Z`);
  const [utc] = [3, 2].map((hours) => clock - hours * 3_600_000).filter((time) => !Number.isNaN(time) && inFinland(time) === at);
  return utc === undefined ? at : new Date(utc).toISOString().slice(0, 16).replace("T", " ");
}

/** Days from one YYYY-MM-DD to another. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000);
/** The first day of the month that many months before the one of this day. */
export const firstOfMonth = (day: string, before: number): string => {
  const [year = 0, month = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 - before, 1)).toISOString().slice(0, 10);
};
export const weekday = (day: string): string => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(day.slice(0, 10)).getUTCDay()] ?? "";
