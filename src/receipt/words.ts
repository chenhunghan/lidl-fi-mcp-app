/**
 * The few words that matter on a receipt. Everything else goes by the
 * receipt's structure. docs/lidl.md says where each was seen.
 */

/** Bottle deposits, paid or given back. Seen: Finnish "Pantti", Dutch "Statiegeld" and "Emballage". A guess: how one that's given back is named in Finnish. */
const DEPOSIT = /(?<!\p{L})(statiegeld|emballage)(?!\p{L})|pant(ti|it)(?!\p{L})|pullokuit(ti|it)(?!\p{L})|pullon?palautus/iu;
export const isDeposit = (label: string): boolean => DEPOSIT.test(label);

/** What everything above costs together. Seen: Finnish "Välisumma". */
export const isSum = (label: string): boolean => /^((väli|loppu)?summa|yhteensä)$/iu.test(label);

/** Discounts on everything rather than the line above. Seen: Dutch "Lidl Plus kassabon", Spanish "Desc. total en compra". The Finnish one comes after "Välisumma", so it needs no word. */
export const isForAll = (label: string): boolean => /kassabon|total en compra/i.test(label);

/** A coupon's discount. Seen: a Finnish compound that ends with "kuponki", a German "5€ Coupon". */
export const isCoupon = (label: string): boolean => /kupon|coupon/i.test(label);
/** Lidl Plus discounts have its name on them in Finnish, Dutch and Swedish. */
export const isLidlPlus = (label: string): boolean => /lidl\s*plus/i.test(label) || isCoupon(label);

/** Totals that a Finnish receipt prints after the payment: everything saved, and what Lidl Plus saved. */
export const SAVED_IN_ALL = /^säästöt yhteensä$/iu;
export const SAVED_WITH_PLUS = /^lidl plus\b\D*$/iu;
