import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { thisComputer } from "../src/files.js";
import { probe } from "../src/probe.js";
import { layoutOf, masked, safeName, shapeOf } from "../src/shape.js";
import { longHistory, SECRETS } from "./emulator/receipts.js";
import { computer } from "./support/computer.js";
import { fill, onDisk, signedIn } from "./support/setup.js";

describe("the probe", () => {
  test("shows how the answers are built, and nothing that they say", async () => {
    const pc = await computer();
    const { code, stdout, stderr } = await pc.run(["probe"]);
    if (process.env["PROBE"]) process.stdout.write(stdout);
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(stdout).toMatch(/=> list of receipts: 3 understood/);
    expect(stdout.match(/=> one receipt: lines, \d+ lines: [^\n]*adds up to the total/g)).toHaveLength(2);
    expect(stdout).toContain("YHTEENSÄ");
    // The sign before a discount's money, by its code, and what the receipt itself says about its discounts and time
    expect(stdout).toMatch(/\|Xxxxxkuponki {2,}<U\+2212>0,00\|/);
    expect(stdout).toMatch(/1 discounts, 1 named as used; adds up to the total\. Saved in all: the same as its lines\. With Lidl Plus: the same as its lines\. Its printed time: the same as in the list/);
    expect(stdout).toContain("Everything was understood. Requests: 7.");
    for (const said of [...Object.values(SECRETS), "Banaani", "Kahvi", "Ruisleipä", "Kuvitelma", "Helsinki", "FI0601", "PROMO", "Juusto", "Joulukinkku", "Enintään", "5,99", "5.99", "8.39", "2025", "23006", "refresh"]) expect(stdout).not.toContain(said);
    // It reads only, and saves only the sign-in and the pace
    expect(pc.lidl.heard.filter((h) => h.host !== "accounts.lidl.com" && h.method !== "GET")).toEqual([]);
    expect(onDisk(pc.folder)).not.toMatch(/Banaani|Kahvi|Kuvitelma/);
  });

  test("lets nothing through, wherever Lidl might put it", async () => {
    // A value of its own in every place: fields, names of fields, elements, attributes, classes, ids, texts
    const { fake, folder, store } = await signedIn();
    const secrets: string[] = [];
    const secret = (kind = secrets.length % 5): string => {
      const letters = [...randomBytes(9)].map((b) => "bcdfghjklmnpqrstvwxz"[b % 20]).join("");
      const digits = [...randomBytes(9)].map((b) => 1 + (b % 9)).join("");
      const made = [letters, `${letters[0]?.toUpperCase()}${letters.slice(1)}`, digits, `${letters}${digits}`, `${letters}@${digits}.fi`][kind] ?? "";
      secrets.push(...(made.match(/[a-z]{6,}|\d{6,}/gi) ?? []));
      return made;
    };
    const receipt = () =>
      `<html><head><title>${secret()}</title><style>.${secret(0)}{}</style></head><body><!-- ${secret()} --><pre><${secret(0)} x="1">${secret()}</${secret(0)}>` +
      `<span id="${secret()}" class="${secret()} article ${secret(0)}" data-${secret(0)}="${secret()}" data-art-id="${secret(2)}" title="${secret()}">${secret()} ${secret(2)}\n${secret()}</span>` +
      `<span id="purchase_list_line_1" class="${secret(0)}" data-art-description="${secret()}">${secret()}   \u22121,00 B</span>` +
      `<span id="purchase_list_line_${secret(2)}">${secret()} pantti KORTTI ${secret(2)} YHTEENSÄ ${secret()}</span></pre>${" ".repeat(200)}</body></html>`;
    const nest = (depth: number): Record<string, unknown> => ({
      id: secret(),
      name: secret(),
      type: secret(1),
      status: secret(),
      title: secret(),
      [secret(0)]: secret(),
      [secret(3)]: Number(secret(2)),
      [`is${secret(1)}Open`]: true,
      list: [secret(), Number(secret(2)) / 100, null],
      date: `2025-12-19T${secret(0)}`,
      code: `${secret(2)},${secret(2)}`,
      text: `${secret()}\n${secret()} ${"-".repeat(200)} \u2212${secret()}\ufffd`,
      html: receipt(),
      ...(depth && { more: nest(depth - 1), items: [nest(depth - 1)] }),
    });
    fake.instead = (h) => {
      if (h.host === "accounts.lidl.com") return undefined;
      const around = nest(1);
      const usual = { id: secret(), date: "2025-12-19T10:00:00Z", totalAmount: 1 };
      if (h.path === "/api/v2/FI/tickets") return { body: JSON.stringify({ ...around, tickets: [{ ...around, ...usual }, { ...nest(0), ...usual, id: secret() }] }) };
      if (h.path.includes("/tickets/")) return { body: JSON.stringify({ ...around, htmlPrintedReceipt: receipt() }) };
      if (h.path.includes("favorite")) return { body: JSON.stringify({ ...around, storeKey: `FI${secret(2).slice(0, 6)}` }) };
      if (h.path.includes("promotionslist")) return { body: JSON.stringify({ sections: [{ ...around, promotions: [{ ...nest(0), id: secret(), title: secret() }] }] }) };
      if (h.path.includes("offers")) return { body: JSON.stringify({ offers: [{ ...around, title: secret() }] }) };
      return h.path.includes("promotionsdetails") ? { body: JSON.stringify(around) } : { status: 404, body: secret() };
    };
    const lines: string[] = [];
    await probe(store, thisComputer(folder), (line) => void lines.push(line), 0);
    const said = lines.join("\n").toLowerCase();
    expect(said).toContain("yhteensä");
    expect(said).toContain("<u+2212>");
    expect(said).toContain("[offers] status 200");
    expect(secrets.length).toBeGreaterThan(300);
    expect(secrets.filter((s) => said.includes(s.toLowerCase()))).toEqual([]);
    // Nor any other word that came from Lidl: only covered ones and those on the lists
    expect(said).not.toMatch(/[1-9]{5}/);
  });

  test("shows a saved receipt that doesn't add up before others, and what doesn't fit", async () => {
    const { fake, folder, store } = await signedIn();
    fake.visits = longHistory(8, 2);
    fill(folder, fake.visits);
    const odd = { ...fake.visits[3]!, total: 1, saved: { all: 5, plus: 5 }, at: "2025-12-11 14:00" };
    fake.visits[3] = odd;
    const db = new DatabaseSync(join(folder, "data.sqlite"));
    db.prepare("UPDATE receipts SET total = 1 WHERE id = ?").run(odd.id);
    db.close();
    const lines: string[] = [];
    expect(await probe(store, thisComputer(folder), (line) => void lines.push(line), 0)).toBe(false);
    expect(fake.asked(/\/v3\//).map((h) => h.path.split("/").at(-1))).toEqual([odd.id, fake.visits[0]!.id, fake.visits[7]!.id]);
    const [first = ""] = lines.filter((l) => l.startsWith("=> one receipt"));
    expect(first).toMatch(/DOESN'T add up to the total\. Saved in all: NOT the same as its lines\. With Lidl Plus: NOT the same as its lines\. Its printed time: NOT the same as in the list, but 2 hours before it/);
  });

  test("a time in the list that isn't the printed one is enough to say that not all was understood", async () => {
    const { fake, folder, store } = await signedIn();
    for (const [at, fine, said] of [["2025-12-15 17:03", true, "the same as in the list"], ["2025-12-15 15:02", false, "NOT the same as in the list, but 2 hours before it"], ["2025-12-15 20:02", false, "NOT the same as in the list, but 3 hours after it"]] as const) {
      fake.visits = [{ ...fake.visits[0]!, at }];
      const lines: string[] = [];
      expect(await probe(store, thisComputer(folder), (line) => void lines.push(line), 0)).toBe(fine);
      expect(lines.join("\n")).toMatch(new RegExp(`adds up to the total\\..* Its printed time: ${said}\\n`));
    }
  });

  test("a refusal stops it, and an odd answer is said by its kind", async () => {
    const { fake, folder, store } = await signedIn();
    const lines: string[] = [];
    fake.instead = (h) => (h.path.includes("/v3/") ? { status: 200, body: "Virtanen" } : h.path.includes("favorite") ? { status: 403, body: "Virtanen" } : undefined);
    expect(await probe(store, thisComputer(folder), (line) => void lines.push(line), 0)).toBe(false);
    const said = lines.join("\n");
    expect(said).toContain("=> one receipt: not understood: no JSON for the receipt");
    expect(said).toContain("[home store] status 403");
    expect(said).toContain("Lidl refused, so this stopped");
    expect(said).not.toContain("Virtanen");
    expect(fake.asked(/promotionslist/)).toEqual([]);
  });
});

describe("covering", () => {
  test("keeps the words that say what a line is, and the shape of the rest", () => {
    expect(masked("Täysmaito 1,5l    2,49 B")).toBe("Xxxxxxxxx 0,0x    0,00 X");
    expect(masked("YHTEENSÄ 34,20 EUR")).toBe("YHTEENSÄ 00,00 EUR");
    expect(masked("Olut 0,33l tölkkipantti")).toBe("Xxxx 0,00x tölkkipantti");
    expect(masked("Yrityspantti Virtasen palautus")).toBe("Xxxxxxpantti Xxxxxxxx palautus");
    expect(masked("Ω中文 ½ 🙂 ١٢")).not.toMatch(/[Ω中文½🙂١٢]/u);
  });
  test("says which sign it is when it's an unusual one, and never which letter, digit or picture", () => {
    expect(masked("Oma   \u22120,50")).toBe("Xxx   <U+2212>0,00");
    expect(masked("\u20130,50 \u00ad0,50 \ufffd0,50 \u00960,50 -0,50")).toBe("<U+2013>0,00 <U+00AD>0,00 <U+FFFD>0,00 <U+0096>0,00 -0,00");
    expect(masked(` ${"\u2500".repeat(40)} `)).toBe(" <U+2500>×40 ");
    // Letters and digits of every kind, circled ones, invisible ones that spell words, and pictures
    for (const letter of ["é", "e\u0301", "Ж", "½", "٣", "ª", "ⅷ", "𝟗", "\u24b6", "\u{1f150}", "\u{e0041}", "\u{1f1eb}", "🙂", "\u4e2d"]) expect(masked(letter), letter).toMatch(/^[xX0?]+$/);
    for (let code = 0x20; code < 0x30000; code++) {
      const c = String.fromCodePoint(code);
      if (/[\p{L}\p{M}\p{N}]/u.test(c) && /U\+/.test(masked(c))) throw new Error(`U+${code.toString(16)} is shown`);
    }
  });
  test("keeps only Lidl's own names of fields", () => {
    expect(["htmlPrintedReceipt", "purchase_list_line_12", "data-art-id", "Virtanen", "virtasenOstot", "couponsUsedCount", "4920123456789012", "a b"].map(safeName)).toEqual(["htmlPrintedReceipt", "purchase_list_line_?", "data-art-id", "?", "?", "couponsUsedCount", "?", "?"]);
  });
  test("a value is shown only where it names a kind of thing", () => {
    expect(shapeOf({ offerType: "Standard", firstName: "Max", type: "Virtanen", sections: [{ name: "AllStores" }], customer: { name: "Page" } }).join("\n")).toBe(
      `  fields\n    offerType: "Standard"\n    firstName: text\n    type: text "Xxxxxxxx"\n    sections: list of 1: fields\n      name: "AllStores"\n    customer: fields\n      name: text`,
    );
  });
  test("a long receipt is cut", () => expect(layoutOf(Array(500).fill("x").join("\n"), 20).filter((l) => l.includes("more lines"))).toEqual(["    … 480 more lines"]));
});
