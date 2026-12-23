import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { longHistory } from "./emulator/receipts.js";
import { call, computer } from "./support/computer.js";
import { onDisk, openStore, OWNER, until } from "./support/setup.js";

const ended = (child: { once(event: "exit", fn: (code: number | null) => void): unknown }) => new Promise<number | null>((done) => child.once("exit", done));

describe("the command", () => {
  test("signs in and answers, all from an assistant", async () => {
    const pc = await computer({ signedIn: false });
    const client = await pc.assistant();
    expect(await call(client, "lidl_receipts")).toContain("Nobody is signed in");
    expect(await call(client, "lidl_sign_in")).toContain("A page has opened");
    expect(await pc.person()).toContain("Done. Go back to your assistant.");
    expect(await call(client, "lidl_receipt")).toContain("Kahvi Tumma 500g: 6.49 €");
    if (process.platform !== "win32") {
      expect(statSync(pc.folder).mode & 0o777).toBe(0o700);
      for (const file of readdirSync(pc.folder)) expect(statSync(join(pc.folder, file)).mode & 0o077, file).toBe(0);
    }
  });

  test("two assistants at once: one sign-in renewed once, each receipt read once", async () => {
    const pc = await computer();
    const [one, two] = await Promise.all([pc.assistant(), pc.assistant()]);
    const answers = await Promise.all([call(one, "lidl_products"), call(two, "lidl_products"), call(one, "lidl_coupons"), call(two, "lidl_receipts")]);
    expect(answers[0]).toContain("Banaani: 2×");
    expect(answers[1]).toBe(answers[0]);
    expect(pc.lidl.renewals).toEqual(["first-refresh"]);
    expect(new Set(pc.lidl.asked(/v3\/FI/).map((h) => h.path)).size).toBe(pc.lidl.asked(/v3\/FI/).length);
  });

  test("ends with its assistant, also while it downloads", async () => {
    const pc = await computer();
    pc.lidl.visits = longHistory(50, 1);
    const child = pc.start();
    const end = ended(child);
    const say = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    say({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    say({ method: "notifications/initialized" });
    say({ id: 2, method: "tools/call", params: { name: "lidl_products", arguments: {} } });
    await until("a receipt", () => pc.lidl.asked(/v3\/FI/).length > 0);
    const from = Date.now();
    child.stdin.end();
    expect(await end).toBe(0);
    expect(Date.now() - from).toBeLessThan(3000);
  });

  test("isn't stopped between a new sign-in at Lidl and saving it", async () => {
    const pc = await computer();
    const child = pc.start(["probe"]);
    const end = ended(child);
    pc.lidl.after = async (h) => {
      if (h.host === "accounts.lidl.com") {
        child.kill("SIGTERM");
        await new Promise((r) => setTimeout(r, 500));
      }
      return undefined;
    };
    await end;
    const saved = openStore(pc.folder).account()?.refresh ?? "";
    expect(saved).not.toBe("first-refresh");
    expect(pc.lidl.refresh.has(saved)).toBe(true);
  });

  test("sign-in in a terminal", async () => {
    const pc = await computer({ signedIn: false });
    const run = pc.run(["sign-in"]);
    await pc.person();
    expect(await run).toEqual({ code: 0, stderr: "", stdout: expect.stringMatching(/^A page has opened in your browser[^]*You're signed in\.\n$/) });
  });

  test("the probe signs the person in first, and that sign-in is the assistant's too", async () => {
    const pc = await computer({ signedIn: false });
    const run = pc.run(["probe"]);
    await pc.person();
    expect(await run).toMatchObject({ code: 0, stdout: expect.stringMatching(/You're signed in\.\n[^]*Everything was understood/) });
    expect(await call(await pc.assistant(), "lidl_receipts")).toContain("3 receipts");
    expect(pc.lidl.renewals).toEqual([]);
  });

  test("reset deletes everything, also a damaged file", async () => {
    const pc = await computer();
    await call(await pc.assistant(), "lidl_receipt");
    expect(await pc.run(["reset"])).toMatchObject({ code: 0, stdout: expect.stringContaining("everything saved is deleted") });
    expect(onDisk(pc.folder)).not.toMatch(/Kahvi|refresh-/);
    expect(openStore(pc.folder).counts(OWNER).all).toBe(0);
    writeFileSync(join(pc.folder, "data.sqlite"), "x".repeat(8192));
    expect(await pc.run(["sign-in"])).toMatchObject({ code: 1, stderr: expect.stringContaining("is damaged. Delete it with the command reset") });
    expect(await pc.run(["reset"])).toMatchObject({ code: 0 });
    expect(existsSync(join(pc.folder, "data.sqlite"))).toBe(false);
  });

  test("an unknown word explains what there is, and touches nothing", async () => {
    const pc = await computer({ signedIn: false });
    expect(await pc.run(["setup"])).toMatchObject({ code: 1, stdout: expect.stringContaining("sign-in   sign in to Lidl Plus") });
    expect(existsSync(pc.folder)).toBe(false);
  });
});
