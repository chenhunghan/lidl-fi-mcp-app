import { describe, expect, test } from "vitest";
import { everyDiscount, read, saved, sumOf } from "../src/receipt/parse.js";
import { printedLines, printedTime, promotionCode, safeText, sourceOf, storeKey, storeOf, summaryOf, timeOf } from "../src/receipt/source.js";
import { type Bought, LAYOUTS, type Look, print, SECRETS, savedOn, sumOf as expected, ticket, VISITS } from "./emulator/receipts.js";

const receipt = (list: Bought[], total?: number, look: Look = {}) => read(sourceOf({ htmlPrintedReceipt: print(list, { ...look, total }) }), total ?? expected(list));
/** Lines as another country prints them */
const printed = (lines: string[], total: number) => read({ kind: "lines", lines: printedLines(lines.join("\n")) }, total);

describe("a printed receipt", () => {
  test("with discounts, weighed goods, several of one and deposits adds up", () => {
    const r = receipt(VISITS[0]!.list);
    expect(r).toEqual({
      discounts: [],
      missing: 0,
      items: [
        { kind: "product", name: "Kahvi Tumma 500g", id: "0104321", amount: 1000, unit: "pcs", price: 599, sum: 599, discounts: [{ label: "Lidl Plus -alennus", saved: 150, plus: true, promotion: promotionCode("PROMO-7f3a-COFFEE") }] },
        { kind: "product", name: "Banaani", id: "0080002", amount: 792, unit: "kg", price: 139, sum: 110, discounts: [] },
        { kind: "product", name: "Kevytmaito 1l", id: "0100077", amount: 2000, unit: "pcs", price: 95, sum: 190, discounts: [] },
        { kind: "deposit", name: "Pantti 0,15x tölkki", id: "0009001", amount: 6000, unit: "pcs", price: 15, sum: 90, discounts: [] },
      ],
    });
  });

  test("exactly one kilo is still a weight, and given-back deposits aren't a discount", () => {
    const r = receipt(VISITS[1]!.list);
    expect(r?.missing).toBe(0);
    expect(r?.items.map((i) => [i.kind, i.name, i.amount, i.unit, i.sum])).toEqual([
      ["product", "Banaani", 1000, "kg", 139],
      ["product", "Kevytmaito 1l", 1000, "pcs", 95],
      ["deposit", "Pullopantit palautus", -1000, "pcs", -340],
    ]);
  });

  test("a price cut belongs to the line above, and a coupon for everything to the receipt", () => {
    const r = receipt(VISITS[2]!.list);
    expect(r?.items[1]?.discounts).toEqual([{ label: "Hinta alennettu -30%", saved: 57, plus: false }]);
    expect(r?.discounts).toEqual([{ label: "Joulukuponki", saved: 200, plus: true }]);
    expect(r?.missing).toBe(0);
  });

  test("a discount larger than what it's below is taken off the whole receipt, not guessed onto one line", () => {
    const r = receipt([{ kind: "product", name: "Tikkuri", art: "1", price: 100 }, { kind: "line", text: "Lidl Plus -etu", sum: -80, className: "discount", promotion: "x" }, { kind: "line", text: "Lidl Plus -etu", sum: -50, className: "discount", promotion: "y" }]);
    expect([r?.items[0]?.discounts.length, r?.discounts.length, r?.missing]).toEqual([1, 1, 0]);
  });

  test("another country's coupon for everything is known by its words", () => {
    const r = receipt([{ kind: "product", name: "Kaas", art: "1", price: 900 }, { kind: "line", text: "Lidl Plus kassabon", sum: -200, className: "discount", promotion: "WHOLE-5" }]);
    expect(r).toMatchObject({ missing: 0, items: [{ discounts: [] }], discounts: [{ saved: 200, promotion: promotionCode("WHOLE-5") }] });
  });

  test("a returned product is negative and adds up", () => {
    const r = printed(
      [
        `<span id="purchase_list_line_1" class="article" data-art-id="55" data-art-quantity="-1" data-unit-price="12,99" data-art-description="Porakone">Porakone  -12,99 A</span>`,
        `<span id="purchase_list_line_2" class="article" data-art-id="56" data-unit-price="3,00" data-art-description="Teippi">Teippi  3,00 A</span>`,
      ],
      -999,
    );
    expect(r?.missing).toBe(0);
    expect(r?.items[0]).toMatchObject({ kind: "product", amount: -1000, sum: -1299 });
  });

  test("one that has something unknown on it doesn't add up, and says by how much", () => {
    expect(receipt(VISITS[1]!.list, 1500)?.missing).toBe(1500 - expected(VISITS[1]!.list));
  });

  test("pieces of one line with the same id are read as one", () => {
    const r = printed(
      [
        `<span id="purchase_list_line_3" class="article" data-art-id="77" data-unit-price="2,49" data-art-description="Voi">Voi </span><span id="purchase_list_line_3" class="article css_bold" data-art-id="77" data-unit-price="2,49">   2,49 B</span>`,
      ],
      249,
    );
    expect(r).toMatchObject({ missing: 0, items: [{ name: "Voi", sum: 249 }] });
    // Also when the first piece ends with money
    const two = printed([`<span id="purchase_list_line_3" class="article" data-art-id="77" data-art-quantity="2">Voi 2,49</span><span id="purchase_list_line_3" class="article">  x 2    4,98 B</span>`], 498);
    expect(two).toMatchObject({ missing: 0, items: [{ amount: 2000, sum: 498 }] });
  });

  test("a discount whose words look like an amount is still a discount", () => {
    expect(receipt([{ kind: "product", name: "Mehu", art: "1", price: 200, count: 3, off: [{ label: "3 x 2 tarjous", sum: 200, promotion: "x" }] }])).toMatchObject({ missing: 0, items: [{ amount: 3000, sum: 600, discounts: [{ label: "3 x 2 tarjous", saved: 200 }] }] });
  });

  test("the Czech kind, without Lidl's data on weighed goods", () => {
    const r = printed(
      [
        `<span id="purchase_list_line_1">Jablka Gala                         21,11 B</span>`,
        `<span id="purchase_list_line_2">  N 0,922 kg x 22,90 Kč/kg</span>`,
        `<span id="purchase_list_line_3">  PT: 0,002 kg</span>`,
      ],
      2111,
    );
    expect(r).toMatchObject({ missing: 0, items: [{ name: "Jablka Gala", unit: "kg", amount: 922, price: 2290, sum: 2111 }] });
  });

  test("the Dutch kind: things that aren't food, a deposit given back, a thousand", () => {
    const r = printed(
      [
        `<span id="purchase_list_line_1" class="article" data-art-id="0502092" data-unit-price="1.034,99" data-art-description="Bandschuurmachine-0502092">Bandschuurmachine-0502092  1.034,99 B</span>`,
        `<span id="purchase_list_line_2" class="css_bold">[X] Emballage   -3,90</span>`,
      ],
      103109,
    );
    expect(r?.missing).toBe(0);
    expect(r?.items.map((i) => [i.kind, i.name, i.sum])).toEqual([["product", "Bandschuurmachine", 103499], ["deposit", "[X] Emballage", -390]]);
  });

  test("a list of items instead of print", () => {
    const source = sourceOf({
      itemsLine: [
        { name: "Woda", quantity: "6", currentUnitPrice: "1,99", originalAmount: "11,94", codeInput: "5900000000001", isWeight: false, discounts: [{ description: "Lidl Plus rabat", amount: "2,00" }], deposit: { quantity: 6, amount: "3,00", unitPrice: "0,50", description: "Kaucja" } },
        { name: "Omenat", quantity: "1,234", currentUnitPrice: "2,00", originalAmount: "2,47", isWeight: true, discounts: [], deposit: null },
      ],
    });
    const r = read(source, 1541);
    expect(r?.missing).toBe(0);
    expect(r?.items.map((i) => [i.kind, i.name, i.amount, i.unit, i.sum])).toEqual([["product", "Woda", 6000, "pcs", 1194], ["deposit", "Kaucja", 6000, "pcs", 300], ["product", "Omenat", 1234, "kg", 247]]);
    expect(r?.items[0]?.discounts).toEqual([{ label: "Lidl Plus rabat", saved: 200, plus: true }]);
  });

  test("nothing it knows isn't read as an empty receipt", () => {
    for (const odd of [{}, { htmlPrintedReceipt: "<p>Pahoittelemme</p>" }, { htmlPrintedReceipt: 5 }, null, "x"]) {
      expect(sourceOf(odd)).toEqual({ kind: "unknown" });
      expect(read(sourceOf(odd), 100)).toBeUndefined();
    }
  });

  test("random receipts always add up, and a changed total never does", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const looks: Look[] = [{}, { ids: "shared" }, { minus: "-" }, { minus: "\ufffd", ids: "shared" }];
    for (let round = 0; round < 300; round++) {
      const look = looks[round % looks.length];
      const list = Array.from({ length: 1 + random(25) }, (_, i): Bought => {
        const off = random(3) ? [] : [{ label: random(2) ? "Lidl Plus -alennus" : "Alennus -30%", sum: 1 + random(50), ...(random(2) && { promotion: `p${i}` }) }];
        switch (random(5)) {
          case 0:
            return { kind: "weighed", name: `Tuote ${i}`, art: String(i), perKilo: 100 + random(3000), grams: 50 + random(3000), off: [] };
          case 1:
            return { kind: "product", name: `Tuote ${i}`, art: String(i), price: 100 + random(3000), count: 2 + random(20), off };
          case 2:
            return { kind: "deposit", name: "Pantti 0,2x pullo", art: "0009003", price: 20, ...(random(2) && { count: 1 + random(12) }) };
          case 3:
            return { kind: "line", text: "Pullonpalautuspantit", sum: -(10 + random(900)), className: "css_bold" };
          default:
            return { kind: "product", name: `Tuote 1,5l ${i}`, art: String(i), price: 60 + random(150_000), off };
        }
      });
      if (!random(3)) list.push({ kind: "coupon", text: "Joulukuponki", off: 1 + random(500) });
      const r = receipt(list, undefined, look);
      expect(r?.missing, print(list, look)).toBe(0);
      expect(sumOf(r!)).toBe(expected(list));
      expect(saved(everyDiscount(r!))).toBe(savedOn(list).all);
      expect(receipt(list, expected(list) + 5, look)?.missing).toBe(5);
    }
  });
});

describe("the Finnish layouts", () => {
  const FINNISH = Object.entries(LAYOUTS).flatMap(([name, list]) => (["own", "shared"] as const).map((ids) => [name, ids, list] as const));

  // What a minus can be: ones from every keyboard and printer, those that got lost in an encoding, and none at all
  const SIGNS = { "minus sign": "\u2212", "hyphen-minus": "-", hyphen: "\u2010", "non-breaking hyphen": "\u2011", "en dash": "\u2013", "em dash": "\u2014", "soft hyphen": "\u00ad", "lost en dash": "\u0096", "replacement character": "\ufffd", "a sign that nobody knows": "\u00ac", "no sign": "" };

  test.each(FINNISH)("%s, pieces with %s ids: adds up with every kind of minus", (_, ids, list) => {
    for (const [name, minus] of Object.entries(SIGNS)) {
      const r = receipt(list, undefined, { ids, minus });
      // A coupon without any sign, class or data can't be told from something bought: then it doesn't add up, and that's said
      if (!minus && list.some((b) => b.kind === "coupon")) expect(r?.missing, name).not.toBe(0);
      else expect([name, r?.missing, saved(everyDiscount(r!))]).toEqual([name, 0, savedOn(list).all]);
    }
  });

  test("a discount in two pieces is one, and belongs to the article above it", () => {
    const r = receipt(LAYOUTS["discounts below articles"]!);
    expect(r?.items.map((i) => [i.kind, i.name, i.amount, i.unit, i.sum])).toEqual([
      ["product", "Kaurahiutale 1kg", 4000, "pcs", 516],
      ["product", "JuustopalaKypsytetty", 604, "kg", 755],
      ["product", "Saippua Sitruunaruoho", 1000, "pcs", 219],
      ["product", "Muistivihko A5 Ruudullinen", 3000, "pcs", 525],
      ["product", "Punajuuri", 1250, "kg", 149],
    ]);
    expect(r?.items[1]?.discounts).toEqual([{ label: "Lidl Plus -alennus", saved: 151, plus: true, promotion: promotionCode("10001") }]);
    // Three for a price: not from Lidl Plus, as the receipt's own total for it says
    expect(r?.items[3]?.discounts).toEqual([{ label: "3 kpl 5 eurolla", saved: 25, plus: false, promotion: promotionCode("20002") }]);
    expect(r?.discounts).toEqual([]);
  });

  test("the sum so far isn't something bought, and the coupon after it is for the whole receipt", () => {
    const r = receipt(LAYOUTS["a coupon after the sum so far"]!);
    expect(r?.items.map((i) => [i.kind, i.name, i.amount, i.sum])).toEqual([
      ["product", "Kivennäisvesi 0,0%", 2000, 178],
      ["deposit", "Pantti 1,5 muovip", 2000, 80],
      ["product", "Pyykinpesuaine Herkkä", 1000, 499],
      ["product", "Huopakynät 24kpl", 1000, 349],
    ]);
    // Not on the last article, though that cost more
    expect(r?.items.flatMap((i) => i.discounts)).toEqual([]);
    expect(r?.discounts).toEqual([{ label: "Talvikuponki", saved: 250, plus: true }]);
  });

  test("a sum so far with another name is known by the line above it and its amount", () => {
    const html = print(LAYOUTS["a coupon after the sum so far"]!).replace("V&auml;lisumma", "Subtotal");
    expect(html).toContain("Subtotal");
    expect(read(sourceOf({ htmlPrintedReceipt: html }), 856)).toMatchObject({ missing: 0, items: { length: 4 } });
  });

  test("an unknown sign means a minus only if the receipt then adds up, and otherwise it's said that it doesn't", () => {
    const list: Bought[] = [{ kind: "product", name: "Kahvi", art: "1", price: 500, off: [{ label: "Lisä", sum: 30, promotion: "x" }] }];
    const look: Look = { minus: "\u00ac" };
    expect(receipt(list, 470, look)).toMatchObject({ missing: 0, items: [{ discounts: [{ saved: 30 }] }] });
    expect(receipt(list, 530, look)).toMatchObject({ missing: 0, items: [{ discounts: [{ saved: -30 }] }] });
    expect(receipt(list, 500, look)?.missing).toBe(30);
    // A sign that's known isn't tried the other way
    expect(receipt(list, 530)?.missing).toBe(60);
  });

  test("a changed total never adds up, whatever the signs", () => {
    for (const [, ids, list] of FINNISH) for (const minus of Object.values(SIGNS)) for (const by of [-7, 1, 13]) expect(receipt(list, expected(list) + by, { ids, minus })?.missing).not.toBe(0);
  });

  test("the receipt's own totals of what was saved are kept, and nothing else from around them", () => {
    const { saved: said, lines } = sourceOf({ htmlPrintedReceipt: print(LAYOUTS["discounts below articles"]!) });
    expect(said).toEqual({ all: 176, plus: 151 });
    expect(JSON.stringify(lines)).not.toMatch(/YHTEENS|Säästö|Alv|0601/);
    expect(sourceOf({ htmlPrintedReceipt: print(LAYOUTS["only weighed goods"]!) }).saved).toBeUndefined();
  });

  test("the printed time counts, unless it's another day altogether", () => {
    const html = print(VISITS[0]!.list, { at: "2025-12-15 17:02" });
    expect(printedTime({ htmlPrintedReceipt: html })).toBe("2025-12-15 17:02");
    for (const odd of [{ htmlPrintedReceipt: html.replace("17:02", "") }, { htmlPrintedReceipt: html.replace("2025-12-15", "x") }, {}, null]) expect(printedTime(odd)).toBeUndefined();
    expect(timeOf("2025-12-15 19:02", "2025-12-15 17:02")).toBe("2025-12-15 17:02");
    expect(timeOf("2025-12-16 01:02", "2025-12-15 23:02")).toBe("2025-12-15 23:02");
    expect(timeOf("2025-12-15 19:02", "2015-01-01 00:00")).toBe("2025-12-15 19:02");
    expect(timeOf("2025-12-15 19:02", undefined)).toBe("2025-12-15 19:02");
  });

  test("coupons and offers that Lidl names as used are kept by their words", () => {
    expect(sourceOf(ticket(VISITS[2]!)).used).toEqual([{ kind: "coupon", title: "Joulun ostoskuponki", discount: "-2,00 €", more: "Yli 5 euron ostoksista" }]);
    expect(sourceOf(ticket(VISITS[0]!)).used).toEqual([{ kind: "offer", title: "Tumma kahvi", more: "500 g" }]);
    expect(sourceOf({ couponsUsed: [{ title: "", discount: "" }, null, 5], offersUsed: "x" }).used).toBeUndefined();
    expect(sourceOf({ couponsUsed: [{ couponTitle: `Etu ${SECRETS.loyalty}` }] }).used).toEqual([{ kind: "coupon", title: "Etu #" }]);
  });
});

describe("what's kept of a receipt", () => {
  test("has no card, terminal, loyalty or other numbers and names from the rest of it", () => {
    const later = { returnedHtmlTickets: [{ ticketId: "77", date: "2025-12-20T10:00:00Z", htmlPrintedReceipt: print(VISITS[1]!.list) }] };
    const kept = JSON.stringify(VISITS.map((v) => sourceOf(ticket(v, later))));
    for (const secret of [...Object.values(SECRETS), ...Object.values(SECRETS).flatMap((s) => s.split(" ")), "99001122334455667788", "012345", "Kortti", "Visa", "YHTEENS", "Kuvitteellinen"]) expect(kept).not.toContain(secret);
    expect(kept).toContain("Banaani");
    expect(kept).not.toContain("PROMO-7f3a");
  });

  test("covers numbers that got among the lines", () => {
    const text = (s: string) => sourceOf({ htmlPrintedReceipt: `<span id="purchase_list_line_1" data-art-id="${"9".repeat(20)}" data-art-description="${s}">${s}   1,00 B</span>` });
    for (const s of [SECRETS.card, SECRETS.cardEnd, SECRETS.loyalty, "4920-1234-5678-9012", "**** **** **** 9012"]) expect(JSON.stringify(text(`Kortti ${s}`))).not.toMatch(/9012|2790|9999|345678/);
    expect(safeText("Woda 1.5l  6 * 3.29")).toBe("Woda 1.5l  6 * 3.29");
    expect(safeText("Oppo 12 345,67")).toBe("Oppo 12 345,67");
  });

  test("has the store's name, however its code is written", () => {
    expect(storeOf(ticket(VISITS[2]!))).toEqual({ code: "702", name: "Lidl Espoo Mielikuvitus" });
    expect(["FI0702", "0702", "702", "fi702", "0"].map(storeKey)).toEqual(["702", "702", "702", "702", "0"]);
    expect(storeOf({ store: { id: "FI1", name: "Lidl", locality: "Oulu" } })).toEqual({ code: "1", name: "Lidl, Oulu" });
    expect(storeOf({})).toBeUndefined();
  });

  test("a row of the list needs an id, a time and a total", () => {
    expect(summaryOf({ id: "1", date: "2025-12-19T22:30:00.0+00:00", totalAmount: 12.3, storeCode: "FI0601" })).toEqual({ id: "1", at: "2025-12-19 22:30", total: 1230, store: "601", coupons: null });
    for (const odd of [{}, null, { id: "1", date: "x", totalAmount: 1 }, { id: "1", date: "2025-12-19" }]) expect(summaryOf(odd)).toBeUndefined();
  });
});
