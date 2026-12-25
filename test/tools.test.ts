import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { describe, expect, test, vi } from "vitest";
import { thisComputer } from "../src/files.js";
import { Lidl } from "../src/lidl/client.js";
import { createServer } from "../src/server.js";
import { SignIn } from "../src/signin/sign-in.js";
import { Sync } from "../src/sync.js";
import { today } from "../src/units.js";
import { type Bought, longHistory, type Printed, SECRETS, sumOf } from "./emulator/receipts.js";
import { fill, later, onDisk, OWNER, signedIn, until } from "./support/setup.js";

async function assistant() {
  const parts = await signedIn();
  const lidl = new Lidl(parts.store, thisComputer(parts.folder), { gapMs: 0 });
  const sync = new Sync(parts.store, lidl, { gapMs: 1, waitMs: 30_000 });
  const opened: string[] = [];
  const signIn = new SignIn(parts.store, lidl, parts.folder, { helper: async () => false, open: (url) => void opened.push(url) });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await createServer({ store: parts.store, lidl, sync, signIn }).connect(there);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(here);
  later(async () => {
    sync.stop();
    await signIn.close();
    await client.close();
  });
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const { content, isError } = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return `${isError ? "ERROR " : ""}${content.map((c) => c.text).join("\n")}`;
  };
  return { ...parts, lidl, sync, client, call, opened };
}

describe("receipts", () => {
  test("a list, newest first, and one with everything on it", async () => {
    const { call } = await assistant();
    await call("lidl_products");
    expect(await call("lidl_receipts")).toBe(
      `3 receipts so far, 13.14 € in all:
#3 Sat 2025-12-20 00:30 Lidl Espoo Mielikuvitus: 5.81 € (2 products, 2.57 € off)
#2 Thu 2025-12-18 18:40 Lidl Helsinki Kuvitelma: -1.06 € (2 products)
#1 Mon 2025-12-15 17:02 Lidl Helsinki Kuvitelma: 8.39 € (3 products, 1.50 € off)`,
    );
    expect(await call("lidl_receipt", { receipt: 1 })).toBe(
      `Receipt #1, Mon 2025-12-15 17:02, Lidl Helsinki Kuvitelma
Kahvi Tumma 500g: 5.99 €, -1.50 € Lidl Plus -alennus → 4.49 €
Banaani: 0.792 kg × 1.39 €/kg = 1.10 €
Kevytmaito 1l: 2 × 0.95 € = 1.90 €
Bottle deposits: 0.90 €
Discounts in all: -1.50 €, already taken off
Offer used: Tumma kahvi (500 g)
Total 8.39 €`,
    );
    expect(await call("lidl_receipt")).toBe(
      `Receipt #3, Sat 2025-12-20 00:30, Lidl Espoo Mielikuvitus
Kahvi Tumma 500g: 6.49 €
Ruisleipä 6kpl: 1.89 €, -0.57 € Hinta alennettu -30% → 1.32 €
Joulukuponki: -2.00 €
Discounts in all: -2.57 €, already taken off
Coupon used: Joulun ostoskuponki, -2,00 € (Yli 5 euron ostoksista), -2.00 €
Total 5.81 €`,
    );
    expect(await call("lidl_receipt", { receipt: 2 })).toContain("Deposits given back: -3.40 €");
  });

  test("one that doesn't add up says so", async () => {
    const { fake, call } = await assistant();
    fake.visits[2]!.total = 700;
    fake.visits[1]!.total = sumOf(fake.visits[1]!.list) - 1;
    await call("lidl_receipts");
    expect(await call("lidl_receipt", { receipt: 3 })).toMatch(/Warning: the lines don't add up to the total, 1\.19 € is missing from them\./);
    expect(await call("lidl_receipt", { receipt: 2 })).toContain("differ by 0.01 €, which may be cash rounding");
    expect(await call("lidl_receipts")).toContain("doesn't add up");
  });

  test("things returned later are shown with the receipt, and not taken off anywhere", async () => {
    const { fake, call } = await assistant();
    const { ticket, print } = await import("./emulator/receipts.js");
    fake.instead = (h) =>
      h.path.endsWith(fake.visits[0]!.id)
        ? { body: JSON.stringify(ticket(fake.visits[0]!, { returnedHtmlTickets: [{ ticketId: "9", date: "2025-12-17T09:00:00Z", htmlPrintedReceipt: print([{ kind: "product", name: "Kahvi Tumma 500g", art: "0104321", price: 449 }]) }] })) }
        : undefined;
    await call("lidl_products");
    expect(await call("lidl_receipt", { receipt: 1 })).toContain("Total 8.39 €\nReturned later, Wed 2025-12-17: Kahvi Tumma 500g (4.49 €). Not taken off the total above.");
    expect(await call("lidl_spending", { from: "2025-12-01" })).toContain("1 receipt had something returned later");
  });

  test("a layout nobody knows shows the total and says that the lines are missing", async () => {
    const { fake, call } = await assistant();
    fake.instead = (h) => (/v3\/FI/.test(h.path) ? { body: JSON.stringify({ receipt: "KAHVI 5,99" }) } : undefined);
    expect(await call("lidl_receipt")).toBe("Receipt #3, Sat 2025-12-20 00:30, store 702\nTotal 5.81 €\nIts lines weren't understood, so only the total is known. The person can look at it in the Lidl Plus app.");
  });

  test("the newest one says when there may be a newer one, and one with a number doesn't", async () => {
    const { fake, store, call } = await assistant();
    await call("lidl_products");
    store.setNote("checked", 1);
    fake.instead = () => "hang up";
    expect(await call("lidl_receipt")).toMatch(/^Receipt #3, [^]*\nTotal 5\.81 €\nNot up to date\. Lidl didn't answer/);
    expect(await call("lidl_receipt", { receipt: 3 })).toMatch(/Total 5\.81 €$/);
    store.signOut();
    expect(await call("lidl_receipt")).toMatch(/\nTotal 5\.81 €\nSigned out: this is only what was saved before/);
  });

  test("a wrong number or day is an answer, not a fault", async () => {
    const { call } = await assistant();
    expect(await call("lidl_receipt", { receipt: 99 })).toBe("ERROR There's no receipt #99. lidl_receipts lists them.");
    expect(await call("lidl_receipts", { from: "2030-01-01" })).toBe("No receipts since 2030-01-01.");
    expect(await call("lidl_receipts", { from: "19.12.2025" })).toMatch(/^ERROR/);
  });
});

describe("questions over time", () => {
  test("a purchase late in the evening is on its day, also before Lidl has given the receipt", async () => {
    const { fake, call } = await assistant();
    fake.visits = [{ ...fake.visits[0]!, id: "winter", date: "2025-12-19T22:30:00.0+00:00" }, { ...fake.visits[1]!, id: "summer", date: "2025-07-05T21:15:00.0+00:00" }];
    fake.instead = (h) => (h.path.includes("/v3/") ? { status: 500 } : undefined);
    expect(await call("lidl_receipts", { from: "2025-12-19", to: "2025-12-19" })).toContain("\n#1 Fri 2025-12-19 22:30 ");
    expect(await call("lidl_receipts", { from: "2025-07-05", to: "2025-07-05" })).toContain("\n#2 Sat 2025-07-05 21:15 ");
    expect(await call("lidl_receipts", { from: "2025-12-20" })).toMatch(/^No receipts since 2025-12-20/);
  });

  test("spending by month and store", async () => {
    const { fake, call } = await assistant();
    fake.visits.push({ ...fake.visits[0]!, id: "nov", date: "2025-11-30T23:59:00+00:00" }, { ...fake.visits[0]!, id: "dec", date: "2025-12-01T00:01:00+00:00" });
    const text = await call("lidl_spending", { from: "2025-11-01" });
    // One minute before and after midnight
    expect(text).toMatch(/2025-11: 8\.39 €, 1 visit\n2025-12: 21\.53 €, 4 visits/);
    expect(text).toMatch(/^29\.92 € on 5 receipts since 2025-11-01, 5\.98 € a visit \(2025-11-30 to 2025-12-20\)\./);
    expect(text).toContain("bottle deposits included");
  });

  test("the last 12 months, without dates", async () => {
    const { fake, call } = await assistant();
    fake.visits = [{ ...fake.visits[0]!, id: "now", date: `${today()}T08:00:00Z` }, { ...fake.visits[0]!, id: "old", date: "2020-01-01T10:00:00Z" }];
    expect(await call("lidl_spending")).toMatch(new RegExp(`^8\\.39 € on 1 receipt since \\d{4}-\\d{2}-01[^]*${today().slice(0, 7)} \\(so far\\): 8\\.39 €`));
  });

  test("the last 12 months are twelve also on the last day of a month", async () => {
    const { fake, call } = await assistant();
    fake.visits = Array.from({ length: 14 }, (_, i) => ({ ...fake.visits[0]!, id: `m${i}`, date: new Date(Date.UTC(2026, 4 - i, 10)).toISOString() }));
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-05-31T12:00:00Z") });
    later(() => vi.useRealTimers());
    const text = await call("lidl_spending");
    expect(text).toMatch(/^100\.68 € on 12 receipts since 2025-06-01,/);
    expect(text.match(/^\d{4}-\d{2}/gm)).toHaveLength(12);
  });

  test("what was bought in some days, and most often", async () => {
    const { call } = await assistant();
    expect(await call("lidl_products", { from: "2025-12-01", to: "2025-12-19" })).toBe(
      `3 products from 2025-12-01 to 2025-12-19, most often bought first (visits, amount, paid after discounts):
Kevytmaito 1l: 2×, 3 pcs, 2.85 €, last 2025-12-18
Banaani: 2×, 1.792 kg, 2.49 €, last 2025-12-18
Kahvi Tumma 500g: 1×, 1 pcs, 4.49 €, last 2025-12-15`,
    );
    expect(await call("lidl_products", { search: "KAHVI tumma", sort: "spent" })).toContain("Kahvi Tumma 500g: 2×, 2 pcs, 10.98 €");
    expect(await call("lidl_products", { search: "olut" })).toBe('No products matching "olut" so far.');
  });

  test("a product's price, by the kilo for weighed goods", async () => {
    const { fake, call } = await assistant();
    fake.visits.unshift({ id: "later", date: "2025-12-21T10:00:00Z", store: "FI0601", list: [{ kind: "weighed", name: "BANAANI", art: "0080002", perKilo: 159, grams: 400 }] });
    expect(await call("lidl_price_history", { product: "banaani" })).toBe(
      `Banaani: 1.39 €/kg (2025-12-15) → 1.59 €/kg (2025-12-21), +14 %
Bought on 3 visits. Shelf price before discounts, per kilo, whenever it was different from the time before:
2025-12-15: 1.39 €/kg
2025-12-21: 1.59 €/kg
A receipt doesn't show a change in package size.`,
    );
    const coffee = await call("lidl_price_history", { product: "kahvi" });
    expect(coffee).toContain("Kahvi Tumma 500g: 5.99 € (2025-12-15) → 6.49 € (2025-12-20), +8 %");
    expect(coffee).toContain("Discounted 1×, lowest 4.49 € on 2025-12-15.");
    expect(await call("lidl_price_history", { product: "a" })).toMatch(/^ERROR/);
    expect(await call("lidl_price_history", { product: "samppanja" })).toMatch(/^No product matches/);
    expect(await call("lidl_price_history", { product: "aa ni" })).toMatch(/^BANAANI|^Banaani/);
  });

  test("coupons had: from receipts, with the coupon's own name when it was seen, and what it's based on", async () => {
    const { call } = await assistant();
    const text = await call("lidl_coupon_history");
    expect(text).toBe(
      `Lidl Plus discounts on receipts so far: 3.50 € off. Other price cuts: 0.57 €.
Used, as the receipts name them, coupons before offers, newest first:
Joulun ostoskuponki, -2,00 €: 1×, last 2025-12-20, 2.00 € off
Tumma kahvi [offer]: 1×, last 2025-12-15
The same savings by discount line, most money first:
the whole receipt (Joulukuponki): 2.00 €, 1×, last 2025-12-20
Kahvit, on Kahvi Tumma 500g: 1.50 €, 1×, last 2025-12-15
Coupons seen in the app since ${today()}, no use found: 1
Juustot, -1,00 € 2 kpl: was active, valid to 2099-12-24
Basis: the receipts. They don't say which discount line belongs to which name, so a name has an amount only where that's clear. Coupons are remembered only from ${today()} on, so earlier unused ones aren't known. This isn't a full history.`,
    );
  });
});

describe("receipts that weren't understood", () => {
  const LINES = ["lidl_products", "lidl_coupon_history", "lidl_price_history"];
  const about = { lidl_price_history: { product: "kahvi" } } as Record<string, Record<string, unknown>>;

  test("are said in every answer from their lines, only when they're in its days", async () => {
    const { fake, call } = await assistant();
    const odd = [fake.visits[0]!.id, fake.visits[1]!.id];
    fake.instead = (h) => (odd.some((id) => h.path.endsWith(id)) ? { body: JSON.stringify({ receipt: "KAHVI 5,99" }) } : undefined);
    for (const tool of LINES) {
      expect(await call(tool, about[tool])).toMatch(/\n2 receipts weren't understood, so what was on them is missing here\.$/);
      expect(await call(tool, { ...about[tool], to: "2025-12-16" })).toMatch(/\n1 receipt wasn't understood, so what was on it is missing here\.$/);
      expect(await call(tool, { ...about[tool], from: "2025-12-19" })).not.toContain("understood");
    }
  });

  test("and so are those that don't add up, but not a cent of rounding", async () => {
    const { fake, call } = await assistant();
    fake.visits[2]!.total = 700;
    fake.visits[1]!.total = sumOf(fake.visits[1]!.list) - 1;
    for (const tool of LINES) expect(await call(tool, about[tool])).toMatch(/\nOn 1 receipt the lines don't add up to the total, so something may be missing or wrong here\.$/);
  });
});

describe("coupons that were used", () => {
  const cheese: Bought = { kind: "product", name: "Juusto", art: "1", price: 900 };
  const visit = (n: number, list: Bought[], used: Printed["used"], more: Partial<Printed> = {}): Printed => ({ id: `2300601${String(n).padStart(17, "0")}`, date: `2025-12-${10 + n}T12:00:00+00:00`, store: "FI0601", list, ...(used && { used }), ...more });

  test("have an amount only where the receipt shows which line is theirs", async () => {
    const { fake, call } = await assistant();
    fake.visits = [
      // Two coupons and two lines: nobody knows which is whose
      visit(4, [{ ...cheese, off: [{ label: "Lidl Plus -kuponki", sum: 100, promotion: "a" }] }, { kind: "coupon", text: "Joulukuponki", off: 200 }], { coupons: [{ couponTitle: "Juustot" }, { couponTitle: "Ostoskuponki" }] }),
      // An offer, and a line that has its words
      visit(3, [{ ...cheese, off: [{ label: "2 kpl 3 eurolla", sum: 40, promotion: "b" }] }], { offers: [{ offerTitle: "Tuorejuusto", offerDescription: "2 kpl 3 eurolla" }] }),
      // A coupon, and only another kind of discount
      visit(2, [{ ...cheese, off: [{ label: "Hinta alennettu -30%", sum: 270 }] }], { coupons: [{ couponTitle: "Kahvit" }] }),
      // Something unknown on the receipt, so its lines prove nothing
      visit(1, [cheese, { kind: "coupon", text: "Joulukuponki", off: 200 }], { coupons: [{ couponTitle: "Leivät" }] }, { total: 650, coupons: 3 }),
    ];
    await call("lidl_products");
    expect((await call("lidl_coupon_history")).split("\n").slice(0, 8)).toEqual([
      "Lidl Plus discounts on receipts so far: 5.00 € off. Other price cuts: 3.10 €.",
      "Used, as the receipts name them, coupons before offers, newest first:",
      "Juustot: 1×, last 2025-12-14",
      "Ostoskuponki: 1×, last 2025-12-14",
      "Kahvit: 1×, last 2025-12-12",
      "Leivät: 1×, last 2025-12-11",
      "Tuorejuusto [offer]: 1×, last 2025-12-13, 0.40 € off",
      "The same savings by discount line, most money first:",
    ]);
    expect(await call("lidl_receipt", { receipt: 4 })).toMatch(/Coupon used: Leivät\nTotal 6\.50 €\n.*add up/);
    expect(await call("lidl_receipt", { receipt: 1 })).toContain("\nCoupon used: Juustot\nCoupon used: Ostoskuponki\nTotal 6.00 €");
  });

  test("Lidl's count is said when it names fewer, and so is a total of savings that the lines don't give", async () => {
    const { fake, call } = await assistant();
    fake.visits = [visit(1, [{ ...cheese, off: [{ label: "Lidl Plus -alennus", sum: 100, promotion: "a" }] }], undefined, { coupons: 2, saved: { all: 150, plus: 100 } })];
    await call("lidl_products");
    expect(await call("lidl_coupon_history")).toContain("\nLidl counts 2 used coupons on these receipts, and names 0 of them here.\n");
    expect(await call("lidl_receipt")).toContain("\nThe receipt itself says 1.50 € saved in all, which isn't the sum of its discount lines.\n");
  });

  test("Lidl's own page of a coupon says that it was used, and that's remembered", async () => {
    const { fake, call } = await assistant();
    fake.coupons[1]!.isRedeemed = true;
    await call("lidl_coupons");
    expect(await call("lidl_coupons", { coupon: 1 })).not.toContain("has been used");
    expect(await call("lidl_coupons", { coupon: 2 })).toContain("Lidl says that it has been used.");
    // The list doesn't say it, and doesn't make it forgotten
    await call("lidl_coupons");
    const history = await call("lidl_coupon_history");
    expect(history).toContain("\nMarked as used by Lidl: Juustot\n");
    expect(history).toContain("no use found: 0\n");
  });
});

describe("coupons and offers", () => {
  test("a list with short numbers, one's conditions, and one changed", async () => {
    const { fake, call } = await assistant();
    expect(await call("lidl_coupons")).toBe(
      `2 coupons now, 1 active:
#2 ACTIVE Juustot, -1,00 € 2 kpl (until Thu 2099-12-24)
#1 Kahvit, -25 % (until Sun 2099-12-27)`,
    );
    expect(await call("lidl_coupons", { coupon: 1 })).toBe("#1 Kahvit, -25 % (until Sun 2099-12-27)\nEnintään 2 kpl taloutta kohden.\nVoimassa Lidl-myymälöissä.");
    expect(await call("lidl_set_coupon", { coupon: 1, active: true })).toBe("Done: #1 Kahvit is active now. Checked in Lidl's list.");
    expect(await call("lidl_set_coupon", { coupon: 1, active: true })).toBe("Nothing to change: #1 Kahvit is already active.");
    expect(await call("lidl_set_coupon", { coupon: 1, active: false })).toContain("is not active now");
    expect(await call("lidl_set_coupon", { coupon: 7, active: true })).toBe("ERROR There's no coupon #7. lidl_coupons lists them.");
    expect(fake.asked(/activation/)).toHaveLength(2);
    expect(fake.coupons.map((c) => c.isActivated)).toEqual([false, true]);
  });

  test("a change without an answer is looked up, never sent again, and said to be unknown when it can't be", async () => {
    const { fake, call } = await assistant();
    await call("lidl_coupons");
    fake.after = (h) => (/activation/.test(h.path) ? "hang up" : undefined);
    expect(await call("lidl_set_coupon", { coupon: 1, active: true })).toBe("Done: #1 Kahvit is active now. Checked in Lidl's list.");
    expect(fake.asked(/activation/)).toHaveLength(1);
    fake.after = (h) => {
      if (!/activation/.test(h.path)) return undefined;
      fake.instead = () => ({ status: 500 });
      return "hang up";
    };
    expect(await call("lidl_set_coupon", { coupon: 1, active: false })).toMatch(/^ERROR Nobody knows whether #1 Kahvit was changed: Lidl didn't answer, or not clearly\. Don't try again before/);
    expect(fake.asked(/activation/)).toHaveLength(2);
  });

  test.each([302, 408])("a change that Lidl makes and answers with a %i is looked up, not said to have failed", async (status) => {
    const { fake, call } = await assistant();
    await call("lidl_coupons");
    fake.instead = (h) => {
      if (!/activation/.test(h.path)) return undefined;
      fake.coupons[0]!.isActivated = true;
      return { status };
    };
    expect(await call("lidl_set_coupon", { coupon: 1, active: true })).toBe("Done: #1 Kahvit is active now. Checked in Lidl's list.");
    expect(fake.asked(/activation/)).toHaveLength(1);
  });

  test("a change that Lidl accepts but doesn't show is said", async () => {
    const { fake, call } = await assistant();
    await call("lidl_coupons");
    fake.instead = (h) => (/activation/.test(h.path) ? { status: 200 } : undefined);
    expect(await call("lidl_set_coupon", { coupon: 1, active: true })).toMatch(/^ERROR Lidl accepted it, but its list still shows #1 Kahvit as not active/);
  });

  test("coupons in a form that isn't known are said, not taken for none", async () => {
    const { fake, call } = await assistant();
    const good = { id: "c-coffee", title: "Kahvit", isActivated: false };
    const say = (...sections: unknown[]) => (fake.instead = (h) => (/promotionslist/.test(h.path) ? { body: JSON.stringify({ sections }) } : undefined));
    for (const section of [{ promotions: "none" }, { promotions: { list: [good] } }, "x", { name: "AllStores", coupons: [good] }, { promotions: [{ ...good, isActivated: "yes" }] }]) {
      say(section);
      expect(await call("lidl_coupons")).toMatch(/^ERROR .*doesn't understand/);
      say({ promotions: [{ ...good, id: "c-tea" }] }, section, { promotions: [{ id: "c-new" }] });
      for (const args of [{}, { search: "juusto" }]) expect(await call("lidl_coupons", args)).toMatch(/\nAt least 2 more in Lidl's list weren't understood and are left out\.$/);
      say({ promotions: [{ ...good, id: "c-other" }] }, section);
      expect(await call("lidl_set_coupon", { coupon: 1, active: true })).toBe("ERROR Coupon #1 (Kahvit) wasn't found in Lidl's list, but a part of that wasn't understood. Nothing was changed.");
    }
    say({ promotions: Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, title: "Tarjous ".repeat(14) + i, isActivated: false })) }, { promotions: "none" });
    expect(await call("lidl_coupons", { limit: 60 })).toMatch(/cut off here.*\nAt least 1 more in Lidl's list/s);
    for (const sections of [[], [{ promotions: [] }], [{ promotions: null }]]) {
      say(...sections);
      expect(await call("lidl_coupons")).toBe("No coupons right now.");
      // An empty section takes nothing from the others
      say({ promotions: [good] }, ...sections);
      expect(await call("lidl_coupons")).toMatch(/^1 coupon now, 0 active:\n#\d+ Kahvit$/);
    }
  });

  test.each([undefined, null])("a coupon without a word about being active (%s) is listed and can be activated, but isn't said to be not active already", async (isActivated) => {
    const { fake, call } = await assistant();
    fake.instead = (h) => (/promotionslist/.test(h.path) ? { body: JSON.stringify({ sections: [{ promotions: [{ id: "c-coffee", title: "Kahvit", isActivated: fake.coupons[0]!.isActivated || isActivated }] }] }) } : undefined);
    expect(await call("lidl_coupons")).toBe("1 coupon now, 0 active:\n#1 Kahvit");
    expect(await call("lidl_set_coupon", { coupon: 1, active: false })).toMatch(/^Lidl's list doesn't say whether #1 Kahvit is active, so nothing was changed\./);
    expect(fake.asked(/activation/)).toEqual([]);
    expect(await call("lidl_set_coupon", { coupon: 1, active: true })).toBe("Done: #1 Kahvit is active now. Checked in Lidl's list.");
    expect(fake.asked(/activation/)).toHaveLength(1);
  });

  test("a coupon that has gone isn't changed", async () => {
    const { fake, call } = await assistant();
    await call("lidl_coupons");
    fake.coupons.shift();
    expect(await call("lidl_set_coupon", { coupon: 1, active: true })).toContain("isn't in Lidl's list any more. Nothing was changed.");
    expect(fake.asked(/activation/)).toEqual([]);
  });

  test("offers in the chosen store, or how to choose one", async () => {
    const { fake, call } = await assistant();
    expect(await call("lidl_offers")).toBe(
      `2 offers in store FI0601:
Kotimaista Joulukinkku: 6.99 € (was 9.99 €, -30 %), n. 3 kg, until Thu 2099-12-24
Mandariini: -50 % 2. tuote, 1 kg, until Thu 2099-12-24`,
    );
    expect(await call("lidl_offers", { search: "liha" })).toMatch(/^1 offer matching "liha" in store FI0601:\nKotimaista Joulukinkku/);
    // An offer that isn't found says nothing about what the store sells
    expect(await call("lidl_offers", { search: "lohipyörykkä" })).toBe(
      `No offers matching "lohipyörykkä" in store FI0601 now. This searched only the store's 2 current offers, not everything it sells: Lidl may well sell it at its normal price, and this server can't look that up. lidl_products tells whether the person has bought it. Names are in Finnish, so a shorter word may find more.`,
    );
    expect(fake.asked(/offers/)).toHaveLength(1);
    const none = await assistant();
    none.fake.offers = [];
    expect(await none.call("lidl_offers", { search: "lohi" })).toBe("Lidl lists no offers in store FI0601 now. That says nothing about what the store sells.");
    const other = await assistant();
    other.fake.home = null;
    expect(await other.call("lidl_offers")).toMatch(/^ERROR No store is chosen/);
    expect(await other.call("lidl_coupons")).toMatch(/^2 coupons/);
  });
});

describe("signing out", () => {
  test("keeps the receipts, or deletes them when the person says so", async () => {
    const { fake, folder, store, call } = await assistant();
    await call("lidl_products");
    expect(await call("lidl_sign_out")).toBe("Signed out. Saved receipts and coupons stay on this computer. Lidl itself isn't told.");
    const asked = fake.heard.length;
    expect(await call("lidl_products", { search: "banaani" })).toMatch(/Banaani: 2×[^]*Signed out: this is only what was saved before/);
    expect(await call("lidl_coupons")).toMatch(/^ERROR Nobody is signed in/);
    expect(await call("lidl_sign_out", { delete_saved: true })).toBe("Nobody was signed in. The saved receipts and coupons are deleted.");
    expect(await call("lidl_products")).toMatch(/^ERROR Nobody is signed in/);
    expect(store.counts(OWNER).all).toBe(0);
    expect(onDisk(folder)).not.toMatch(/Banaani|Kahvi|refresh-/);
    expect(fake.heard).toHaveLength(asked);
  });

  test("says that both are gone, when someone was signed in", async () => {
    const { store, call } = await assistant();
    await call("lidl_products");
    expect(await call("lidl_sign_out", { delete_saved: true })).toBe("Signed out. The saved receipts and coupons are deleted too. Lidl itself isn't told.");
    expect(store.counts(OWNER).all).toBe(0);
  });

  test("also ends a sign-in that's on its way, when nobody is signed in yet", async () => {
    for (const delete_saved of [false, true]) {
      const { fake, store, call, opened } = await assistant();
      store.forgetAll();
      await call("lidl_sign_in");
      const url = opened[0]!;
      const address = fake.signInAt((await fetch(url.replace("/start?", "/lidl?"), { redirect: "manual" })).headers.get("location")!);
      const go = fake.hold(/connect\/token/);
      const finishing = fetch(url.replace("/start?", "/by-hand?"), { method: "POST", headers: { Origin: new URL(url).origin }, body: new URLSearchParams({ address }) });
      await until("Lidl to be asked", () => fake.heard.length);
      expect(await call("lidl_sign_out", { delete_saved })).toMatch(delete_saved ? /^Nobody was signed in\. The saved receipts and coupons are deleted\.$/ : /^ERROR Nobody is signed in/);
      go();
      await finishing;
      expect(store.account()).toBeUndefined();
    }
  });

  test("another person's sign-in doesn't show the first one's receipts", async () => {
    const { store, call } = await assistant();
    await call("lidl_products");
    store.signIn({ owner: "somebody-else", refresh: "x", access: null, expires: 0 });
    expect(await call("lidl_receipts")).not.toMatch(/#\d/);
  });
});

describe("what an assistant sees", () => {
  test("tools that say what they change", async () => {
    const { client } = await assistant();
    const { tools } = await client.listTools();
    const kinds = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.readOnlyHint ? "reads" : t.annotations?.destructiveHint ? "deletes" : "changes"]));
    expect(kinds).toEqual({
      lidl_receipts: "reads",
      lidl_receipt: "reads",
      lidl_spending: "reads",
      lidl_products: "reads",
      lidl_price_history: "reads",
      lidl_coupon_history: "reads",
      lidl_coupons: "reads",
      lidl_set_coupon: "changes",
      lidl_offers: "reads",
      lidl_sign_in: "changes",
      lidl_sign_out: "deletes",
    });
    const size = JSON.stringify(tools).length;
    if (process.env["SIZES"]) console.log(`tool list: ${size} characters`);
    expect(size).toBeLessThan(9000);
  });

  test("short answers, also after two years of shopping", async () => {
    const { fake, folder, call } = await assistant();
    fake.visits = longHistory(220, 30);
    fake.coupons = Array.from({ length: 90 }, (_, i) => ({ ...fake.coupons[0]!, id: `c${i}`, promotionId: `P-${i}`, title: `Täysjyväpatonki tai sämpylä ${i}` }));
    fake.offers = Array.from({ length: 250 }, (_, i) => ({ ...fake.offers[0]!, title: `Joulukinkku ${i}`, category: `Osasto ${i % 15}` }));
    fill(folder, fake.visits);
    const usual: Record<string, Record<string, unknown>> = {
      lidl_receipts: {},
      lidl_receipt: {},
      lidl_spending: { from: "2020-01-01" },
      lidl_products: {},
      lidl_price_history: { product: "Juustoviipale 1 300g" },
      lidl_coupon_history: {},
      lidl_coupons: {},
      lidl_offers: {},
    };
    const sizes: Record<string, [number, number]> = {};
    for (const [name, args] of Object.entries(usual)) {
      const text = await call(name, args);
      const most = await call(name, { ...args, ...(name !== "lidl_spending" && { limit: name === "lidl_receipts" ? 50 : name === "lidl_receipt" ? 100 : 60 }) });
      sizes[name] = [text.length, most.length];
      expect(text, name).not.toMatch(/^ERROR/);
      expect(text.length, name).toBeLessThan(2600);
      expect(most.length, name).toBeLessThan(6100);
      for (const secret of Object.values(SECRETS)) expect(most).not.toContain(secret);
    }
    if (process.env["SIZES"]) console.log(sizes);
    expect(await call("lidl_products")).toMatch(/… and \d+ more products\. Search for a name/);
    expect(await call("lidl_receipts")).toContain("… and 210 more older receipts.");
    expect(await call("lidl_receipt", { skip: 20, limit: 5 })).toContain("… and 5 more products. Ask again with skip 25.");
  });

  test("an answer that's too long is cut, but not what it says about what's missing", async () => {
    const { fake, folder, store, call } = await assistant();
    fake.visits = longHistory(50, 30).map((v) => ({ ...v, list: v.list.map((b) => ("name" in b ? { ...b, name: `${b.name} ja sen oikein hyvin pitkä nimi` } : b)) }));
    fill(folder, fake.visits);
    store.signOut();
    const text = await call("lidl_products", { limit: 60 });
    expect(text).toMatch(/\n… cut off here\. Ask for less at a time\.\nSigned out: this is only what was saved before\. [^\n]*$/);
    expect(text.length).toBeLessThanOrEqual(6000);
  });

  test("a long receipt that's cut still says its total, and that its lines don't add up", async () => {
    const { fake, call } = await assistant();
    const [visit] = longHistory(1, 100);
    const list = visit!.list.map((b) => ("name" in b ? { ...b, name: `${b.name} ja sen oikein hyvin pitkä nimi` } : b));
    fake.visits = [{ ...visit!, list, total: sumOf(list) + 500 }];
    for (const args of [{}, { receipt: 1 }]) {
      const text = await call("lidl_receipt", { ...args, limit: 100 });
      expect(text).toMatch(/\n… cut off here\. Ask for less at a time\.\nTotal [\d.]+ €\nWarning: the lines don't add up to the total, 5\.00 € is missing from them/);
      expect(text.length).toBeLessThanOrEqual(6000);
    }
  });

  test("many later returns don't take the place of the total", async () => {
    const { fake, folder, store, call } = await assistant();
    fake.visits = longHistory(1, 100);
    fill(folder, fake.visits);
    const { n, at, source } = store.receipts(OWNER)[0]!;
    const refund = { at: "2025-12-21 10:00", lines: source!.lines! };
    store.fetched(OWNER, n, { ...source!, refunds: Array.from({ length: 40 }, () => refund) }, at, undefined);
    store.signOut();
    const text = await call("lidl_receipt", { limit: 100 });
    expect(text.length).toBeLessThanOrEqual(6000);
    expect(text).toMatch(/\nTotal [\d.]+ €\n(Returned later[^\n]+\n){5}… and 35 more returns\. [^\n]+\nSigned out: this is only what was saved before\./);
  });

  test("signing in opens a page and never asks for anything in the chat", async () => {
    const { store, call, opened } = await assistant();
    store.forgetAll();
    expect(await call("lidl_receipts")).toBe("ERROR Nobody is signed in to Lidl Plus on this computer. If the person wants to sign in, use lidl_sign_in.");
    const text = await call("lidl_sign_in");
    expect(opened).toHaveLength(1);
    expect(text).toContain(opened[0]);
    expect(text).toContain("Never ask for their password");
    await call("lidl_sign_in");
    expect(opened[1]).toBe(opened[0]);
  });
});
