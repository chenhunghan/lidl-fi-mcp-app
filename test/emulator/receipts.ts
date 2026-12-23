/**
 * Invented receipts, printed the way the Finnish ones are (docs/lidl.md). How
 * given-back bottles are printed is still a guess.
 */
export type Bought =
  | { kind: "product" | "deposit"; name: string; art: string; price: number; count?: number; off?: Off[] }
  | { kind: "weighed"; name: string; art: string; perKilo: number; grams: number; off?: Off[]; /** Its second line has no class and no data */ bare?: boolean }
  /** The sum so far, and a coupon on all of it, without a class or any data */
  | { kind: "coupon"; text: string; off: number }
  | { kind: "line"; text: string; sum: number; className?: string; promotion?: string };
export interface Off {
  label: string;
  sum: number;
  promotion?: string;
}

/** What isn't known, since the probe covers it, so the tests try all of it */
export interface Look {
  /** The sign before money that's taken off */
  minus?: string;
  /** Whether the pieces of one line have an id each, as in Finland, or share one, as in Sweden */
  ids?: "shared" | "own";
}

/** What must never be saved or answered: every receipt has it, outside the list of what was bought. */
export const SECRETS = {
  card: "4920 1234 5678 9012",
  cardEnd: "************9012",
  terminal: "T88431207",
  loyalty: "2790012345678",
  approval: "A0000000031010",
  cashier: "Myyjä Aurinkoinen",
};

export const MINUS = "\u2212";
const money = (cents: number, minus = MINUS): string => `${cents < 0 ? minus : ""}${Math.floor(Math.abs(cents) / 100)},${String(Math.abs(cents) % 100).padStart(2, "0")}`;
const kilos = (grams: number): string => (grams / 1000).toFixed(3).replace(".", ",");
const html = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/ä/g, "&auml;").replace(/ö/g, "&ouml;").replace(/"/g, "&quot;");
const wide = (left: string, right: string, width = 42) => `${left}${" ".repeat(Math.max(2, width - left.length - right.length))}${right}`;

const grossOf = (b: Bought): number => (b.kind === "line" ? b.sum : b.kind === "coupon" ? 0 : b.kind === "weighed" ? Math.round((b.perKilo * b.grams) / 1000) : b.price * (b.count ?? 1));
const offOf = (b: Bought): Off[] => (b.kind === "line" ? [] : b.kind === "coupon" ? [{ label: b.text, sum: b.off }] : (b.off ?? []));
const sumOff = (list: Off[]): number => list.reduce((all, o) => all + o.sum, 0);
export const sumOf = (list: Bought[]): number => list.reduce((sum, b) => sum + grossOf(b) - sumOff(offOf(b)), 0);

/** What the receipt says was saved, in all and with Lidl Plus */
export function savedOn(list: Bought[]): { all: number; plus: number } {
  const off = list.flatMap((b) => (b.kind === "line" ? (b.className === "discount" ? [{ label: b.text, sum: -b.sum }] : []) : offOf(b)));
  return { all: sumOff(off), plus: sumOff(off.filter((o) => /lidl plus|kuponki/i.test(o.label))) };
}

export function print(list: Bought[], { minus = MINUS, ids = "own", total = sumOf(list), saved = savedOn(list), at = "2025-12-15 17:02" }: Look & Pick<Printed, "total" | "saved"> & { at?: string | undefined } = {}): string {
  let n = 0;
  const line = (attributes: string, text: string) => `<span id="purchase_list_line_${++n}"${attributes}>${html(text)}</span>`;
  /** Words, money and the spaces around them in elements of their own */
  const pieces = (attributes: string, parts: string[]) => {
    const first = n + 1;
    const all = parts.map((text) => line(attributes, text)).join("");
    if (ids === "own") return all;
    n = first;
    return all.replace(/_line_\d+/g, `_line_${first}`);
  };
  const between = (label: string, sum: string) => " ".repeat(Math.max(1, 38 - label.length - sum.length));
  const lines = [line(' class="currency" data-currency="€"', wide("", "EUR", 39))];
  let sum = 0;
  for (const b of list) {
    if (b.kind === "coupon") {
      lines.push(line("", wide("", "-------")), pieces(' class="css_bold"', ["Välisumma", between("Välisumma", money(sum)), money(sum), "   "]), line("", wide(b.text, money(-b.off, minus))));
    } else if (b.kind === "line") {
      lines.push(line(`${b.className === undefined ? "" : ` class="${b.className}"`}${b.promotion === undefined ? "" : ` data-promotion-id="${b.promotion}"`}`, wide(b.text, `${money(b.sum, minus)}${b.className === "discount" ? "" : "  B"}`)));
    } else {
      const weighed = b.kind === "weighed";
      const quantity = weighed ? kilos(b.grams) : b.count ? String(b.count) : undefined;
      const price = money(weighed ? b.perKilo : b.price);
      const data = ` class="article" data-art-id="${b.art}"${quantity ? ` data-art-quantity="${quantity}"` : ""} data-unit-price="${price}" data-tax-type="B" data-art-description="${html(b.name)}"`;
      lines.push(line(data, wide(b.name, `${money(grossOf(b))}  B`)));
      if (weighed) lines.push(line(b.bare ? "" : data, `   ${quantity} kg x   ${price} EUR/kg`));
      else if (quantity) lines.push(line(data, `    ${quantity} x ${price}   EUR   `));
      for (const o of b.off ?? []) lines.push(pieces(` class="discount css_bold"${o.promotion === undefined ? "" : ` data-promotion-id="${o.promotion}"`}`, ["   ", o.label, between(o.label, money(-o.sum, minus)), money(-o.sum, minus), "   "]));
    }
    sum += grossOf(b) - sumOff(offOf(b));
  }
  const [day = "", time = ""] = at.split(" ");
  const short = day.split("-").reverse().join(".").replace(".20", ".");
  return `<!DOCTYPE html><html><head><meta http-equiv="content-type" content="text/html; charset=UTF-8"/><style>.css_bold{font-weight:bold}</style></head>
<body><pre>
<span class="header" data-till-country="FI" data-receipt-language="fi"><span id="header_line_1">        Kuvitteellinen katu 5        </span>
<span id="header_line_2">  ${SECRETS.cashier}  Lidl Plus ${SECRETS.loyalty}</span>
</span><span class="purchase_list">${lines.join("\n")}
</span><span class="purchase_summary"><span id="purchase_summary_1">${wide("", "-----------")}</span>
<span id="purchase_summary_2">${html(wide("YHTEENSÄ", money(total, minus)))}</span>
<span id="purchase_summary_3">${wide("", "===========")}</span>
<span id="purchase_summary_4" data-tender-description="Korttimaksu">${wide("Korttimaksu", money(total, minus))}</span>
</span><span class="purchase_tender_information"><span id="purchase_tender_information_1">KORTTIMAKSU  Visa Debit ${SECRETS.cardEnd}</span>
<span id="purchase_tender_information_2">${SECRETS.card} ${SECRETS.terminal} ${SECRETS.approval}</span>
<span id="purchase_tender_information_3">YHTEENSÄ                       EUR ${(total / 100).toFixed(2)}</span>
${saved?.all ? `<span id="purchase_tender_information_4" class="css_bold">S&auml;&auml;st&ouml;t yhteens&auml;</span><span id="purchase_tender_information_5" class="css_bold">${wide("", money(saved.all), 24)}</span>\n` : ""}</span>${
    saved?.plus ? `<span id="savings_info_line_1" class="css_bold">Lidl Plus -s&auml;&auml;st&ouml;si </span><span id="savings_info_line_2" class="css_bold">${money(saved.plus)}</span>\n` : ""
  }<span class="vat_info"><span id="vat_info_line_1">   Alv%   Vero  +  Netto    =   Brutto  </span>
<span id="vat_info_line_2" data-tax-type="B" data-tax-percentage="14,00"> B 14,0%   ${money(Math.round(total * 0.12))}     ${money(Math.round(total * 0.88))}          ${money(total)}   </span></span>
<span class="return_code"><span id="return_code_line_1">99001122334455667788</span></span>
<span id="receipt_data_line_1" data-store="601" data-sequence-number="012345" data-till="3" data-date="${day}">0601   012345/3           ${short}   ${time}</span>
<span class="footer">Kiitos k&auml;ynnist&auml;!</span></pre></body></html>`;
}

const coffee = (price: number, off?: Off[]): Bought => ({ kind: "product", name: "Kahvi Tumma 500g", art: "0104321", price, ...(off && { off }) });
const banana = (grams: number, perKilo = 139): Bought => ({ kind: "weighed", name: "Banaani", art: "0080002", perKilo, grams });
const milk = (count: number, price = 95): Bought => ({ kind: "product", name: "Kevytmaito 1l", art: "0100077", price, ...(count > 1 && { count }) });
export const PROMOTION = "PROMO-7f3a-COFFEE";

export interface Printed {
  id: string;
  /** As in Lidl's list: the store's own time, marked as UTC */
  date: string;
  store: string;
  list: Bought[];
  /** Differs from the lines when something is printed that nobody understands */
  total?: number;
  /** The totals of what was saved, when they aren't what the lines say */
  saved?: { all?: number; plus?: number };
  /** The time on the paper, when it isn't the same as in Lidl's list */
  at?: string;
  coupons?: number;
  used?: { coupons?: { couponTitle: string; discount?: string; couponDescription?: string }[]; offers?: { offerTitle: string; offerDescription?: string }[] };
  look?: Look;
}

/** A few visits with everything that a receipt can have. */
export const VISITS: Printed[] = [
  {
    id: "230060101202512151000010",
    date: "2025-12-15T17:02:11+00:00",
    store: "FI0601",
    list: [coffee(599, [{ label: "Lidl Plus -alennus", sum: 150, promotion: PROMOTION }]), banana(792), milk(2), { kind: "deposit", name: "Pantti 0,15x tölkki", art: "0009001", price: 15, count: 6 }],
    used: { offers: [{ offerTitle: "Tumma kahvi", offerDescription: "500 g" }] },
  },
  { id: "230060101202512181000020", date: "2025-12-18T18:40:00+00:00", store: "FI0601", list: [banana(1000), milk(1), { kind: "line", text: "Pullopantit palautus", sum: -340, className: "css_bold" }] },
  {
    id: "230070201202512191000030",
    date: "2025-12-20T00:30:00+00:00",
    store: "FI0702",
    coupons: 1,
    list: [coffee(649), { kind: "product", name: "Ruisleipä 6kpl", art: "0077001", price: 189, off: [{ label: "Hinta alennettu -30%", sum: 57 }] }, { kind: "coupon", text: "Joulukuponki", off: 200 }],
    used: { coupons: [{ couponTitle: "Joulun ostoskuponki", discount: "-2,00 €", couponDescription: "Yli 5 euron ostoksista" }] },
  },
];

/** Everything that Finnish receipts are known to print, in invented purchases: discounts below articles and one for several of a kind, a coupon after the sum so far, and weighed goods. */
export const LAYOUTS: Record<string, Bought[]> = {
  "discounts below articles": [
    { kind: "product", name: "Kaurahiutale 1kg", art: "10440011", price: 129, count: 4 },
    { kind: "weighed", name: "JuustopalaKypsytetty", art: "2300011122233", perKilo: 1250, grams: 604, bare: true, off: [{ label: "Lidl Plus -alennus", sum: 151, promotion: "10001" }] },
    { kind: "product", name: "Saippua Sitruunaruoho", art: "10440012", price: 219 },
    { kind: "product", name: "Muistivihko A5 Ruudullinen", art: "2300011122240", price: 175, count: 3, off: [{ label: "3 kpl 5 eurolla", sum: 25, promotion: "20002" }] },
    { kind: "weighed", name: "Punajuuri", art: "80123", perKilo: 119, grams: 1250 },
  ],
  "a coupon after the sum so far": [
    { kind: "product", name: "Kivennäisvesi 0,0%", art: "2300011122257", price: 89, count: 2 },
    { kind: "deposit", name: "Pantti 1,5 muovip", art: "0009002", price: 40, count: 2 },
    { kind: "product", name: "Pyykinpesuaine Herkkä", art: "10440013", price: 499 },
    { kind: "product", name: "Huopakynät 24kpl", art: "2300011122264", price: 349 },
    { kind: "coupon", text: "Talvikuponki", off: 250 },
  ],
  "only weighed goods": [
    { kind: "weighed", name: "Punajuuri", art: "80123", perKilo: 119, grams: 1250 },
    { kind: "weighed", name: "Omena Kotimainen", art: "10440014", perKilo: 249, grams: 815 },
    { kind: "weighed", name: "Lanttu", art: "10440015", perKilo: 99, grams: 1430 },
  ],
};

/** The answer for one receipt, with the fields around it that nobody should keep. */
export function ticket(v: Printed, more: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: v.id,
    // Without a zone here
    date: v.date.slice(0, 19),
    totalAmount: (v.total ?? sumOf(v.list)) / 100,
    barCode: "99001122334455667788",
    loyaltyCard: SECRETS.loyalty,
    workstation: "3",
    operator: SECRETS.cashier,
    ticketType: "HTML",
    couponsUsed: (v.used?.coupons ?? []).map((c) => ({ title: "", discount: "", ...c })),
    offersUsed: v.used?.offers ?? [],
    returnedHtmlTickets: [],
    store: { id: v.store, name: v.store === "FI0601" ? "Lidl Helsinki Kuvitelma" : "Lidl Espoo Mielikuvitus", address: "Kuvitteellinen katu 5", postalCode: "00100", locality: v.store === "FI0601" ? "Helsinki" : "Espoo" },
    payments: [{ type: "CreditCard", amount: "1,00", cardInfo: { accountNumber: SECRETS.cardEnd, terminalId: SECRETS.terminal, authorizationNumber: SECRETS.approval } }],
    isHtml: true,
    languageCode: "fi",
    htmlPrintedReceipt: print(v.list, { ...v.look, total: v.total, saved: v.saved, at: v.at ?? v.date.slice(0, 16).replace("T", " ") }),
    ...more,
  };
}

/** Many visits, for measuring answers: `count` of them, three days apart, with `lines` products each. */
export function longHistory(count: number, lines: number): Printed[] {
  const names = Array.from({ length: 160 }, (_, i) => `${["Täysjyväpatonki", "Juustoviipale", "Kirsikkatomaatti", "Broilerin fileesuikale"][i % 4]} ${i} 300g`);
  return Array.from({ length: count }, (_, v) => ({
    id: `2300601${String(v).padStart(16, "0")}`,
    date: new Date(Date.parse("2025-12-20T16:00:00Z") - v * 3 * 86_400_000).toISOString().replace("Z", "+00:00"),
    store: `FI${String(600 + (v % 12)).padStart(4, "0")}`,
    coupons: v % 3 ? 0 : 1,
    used: {
      offers: [{ offerTitle: names[v % names.length] ?? "", offerDescription: "2 kpl 3 eurolla" }],
      coupons: v % 3 ? [] : [{ couponTitle: `Kuponki ${names[(v * 11) % names.length]}`, discount: "-25 %", couponDescription: "Enintään 2 kpl taloutta kohden" }],
    },
    list: Array.from({ length: lines }, (_, l): Bought => {
      const i = (l * 7 + v) % names.length;
      const off = l % 5 === 0 ? [{ label: "Lidl Plus -alennus", sum: 20 + (l % 7), promotion: `P-${i}` }] : [];
      return { kind: "product", name: names[i] ?? "", art: String(100_000 + i), price: 100 + i * 3 + Math.floor((count - v) / 20) * 5, off };
    }),
  }));
}
