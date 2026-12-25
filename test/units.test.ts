import { describe, expect, test } from "vitest";
import { cents, daysBetween, euros, firstOfMonth, localTime, plain, storeTime, thousandths, utcTime, weekday } from "../src/units.js";

describe("money and amounts", () => {
  test.each([
    ["2,19", 219],
    ["-0,21", -21],
    ["0,21-", -21],
    ["\u22123,40", -340],
    ["1.234,56", 123456],
    ["1 234,56 €", 123456],
    ["12", 1200],
    ["1.234", 123400],
    ["2.5", 250],
    [2.19, 219],
    [1.005, 101],
    [-3.4, -340],
    ["1,234", undefined],
    ["", undefined],
    ["abc", undefined],
    ["1,2,3x", undefined],
    [null, undefined],
    [Number.NaN, undefined],
  ])("%j is %j cents", (text, value) => expect(cents(text)).toBe(value));

  test.each([["0,792", 792], ["2", 2000], ["1.5", 1500], ["-1", -1000], ["0.7921", undefined]])("%j is %j thousandths", (text, value) => expect(thousandths(text)).toBe(value));

  test("are written the same way everywhere", () => {
    expect([1234, 5, -340, 0].map(euros)).toEqual(["12.34 €", "0.05 €", "-3.40 €", "0.00 €"]);
    expect([792, 2000, -1000].map(plain)).toEqual(["0.792", "2", "-1"]);
  });
});

describe("days and times", () => {
  test("are Finland's, in winter and summer", () => {
    expect(localTime("2025-12-19T22:30:00+00:00")).toBe("2025-12-20 00:30");
    expect(localTime("2025-06-19T22:30:00Z")).toBe("2025-06-20 01:30");
    expect(localTime("2025-12-19T15:02:11.123Z")).toBe("2025-12-19 17:02");
  });
  test("without a zone are the store's own", () => {
    expect(localTime("2025-12-19T15:02:11")).toBe("2025-12-19 15:02");
    expect(localTime("2025-12-19")).toBe("2025-12-19 00:00");
  });
  test("in Lidl's list are the store's own, whatever zone they're marked with", () => {
    for (const zone of ["+00:00", "Z", "+0000", " +00:00", ""]) for (const part of ["", ":11", ":11.0", ":11.123"]) expect(storeTime(`2025-12-19T22:30${part}${zone}`)).toBe("2025-12-19 22:30");
    expect(storeTime("2025-06-19T22:30:00.0+00:00")).toBe("2025-06-19 22:30");
    expect(["2025-12-19", "19.12.2025", "2025-13-45T10:00:00+00:00", 5, null].map(storeTime)).toEqual(["2025-12-19 00:00", undefined, undefined, undefined, undefined]);
  });
  test("that were taken for UTC can be put right, in every hour of three years", () => {
    let unclear = 0;
    for (let time = Date.parse("2024-01-01T00:59:00Z"); time < Date.parse("2027-01-01"); time += 3_600_000) {
      const listed = new Date(time).toISOString();
      if (utcTime(localTime(listed)!) !== storeTime(listed)) unclear++;
    }
    // Only the hour that comes twice each autumn, in the middle of the night
    expect(unclear).toBe(3);
    expect(utcTime("x")).toBe("x");
  });
  test("aren't made up", () => expect(["19.12.2025", "2025-13-45", 5, null, ""].map(localTime)).toEqual(Array(5).fill(undefined)));
  test("can be counted", () => {
    expect(daysBetween("2025-12-15 17:02", "2025-12-20 00:30")).toBe(5);
    expect([firstOfMonth("2025-12-31", 11), firstOfMonth("2026-03-31", 1), firstOfMonth("2026-05-31", 11), firstOfMonth("2026-01-01", 0)]).toEqual(["2025-01-01", "2026-02-01", "2025-06-01", "2026-01-01"]);
    expect(weekday("2025-12-19 23:59")).toBe("Fri");
  });
});
