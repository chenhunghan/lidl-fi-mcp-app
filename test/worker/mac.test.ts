/** The line that a person pastes in Terminal, run as they would, with an address of its own: Lidl's isn't touched, and no browser opens. */
import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { macScript } from "../../src/worker/mac.js";
import { later, until } from "../support/setup.js";

const run = promisify(execFile);

/** A home of its own, in the real one: macOS starts no such app from a temporary folder */
function home(scheme: string) {
  const folder = mkdtempSync(join(homedir(), ".lidl-fi-test-"));
  later(() => rmSync(folder, { recursive: true, force: true }));
  const [script, opener, opened] = ["mac.sh", "opener", "opened"].map((f) => join(folder, f)) as [string, string, string];
  writeFileSync(opener, `#!/bin/sh\nprintf '%s\\n' "$1" >> ${opened}\n`);
  chmodSync(opener, 0o755);
  writeFileSync(script, macScript("https://mine.example", scheme, opener));
  // In a terminal, with the script coming through a pipe as from curl. The first pipe is for `script`, which takes no socket
  const terminal = spawn("/bin/sh", ["-c", `cat | script -q /dev/null /bin/sh -c "cat '${script}' | sh"`], { env: { ...process.env, HOME: folder }, detached: true });
  let open = true;
  const close = () => open && process.kill(-terminal.pid!, "SIGHUP");
  let said = "";
  terminal.stdout.on("data", (d: Buffer) => (said += d.toString()));
  const ended = new Promise<void>((done) => terminal.once("exit", () => done(void (open = false))));
  later(close);
  return { folder, close, enter: () => terminal.stdin.end("\n"), ended, said: () => said, opened: () => (existsSync(opened) ? readFileSync(opened, "utf8").trim().split("\n") : []), app: join(folder, ".lidl-fi-sign-in") };
}

describe.runIf(process.platform === "darwin")("on a Mac", () => {
  test("passes the answer on unchanged, runs nothing that's in it, and leaves nothing behind", async () => {
    const scheme = `lidl-fi-mac-${process.pid}`;
    const mac = home(scheme);
    await until("the app", () => mac.said().includes("Ready."));
    const answer = `code=abc-123&scope=openid%20profile&state=x_y'"$(touch ${mac.folder}/bad)\`;`;
    await run("open", ["-g", `${scheme}://callback?${answer}`]);
    const url = await until("the address", () => mac.opened()[0]);
    expect(decodeURIComponent(url)).toBe(`https://mine.example/lidl/back?${decodeURIComponent(answer)}`);
    expect(existsSync(join(mac.folder, "bad"))).toBe(false);

    mac.enter();
    await mac.ended;
    expect(mac.said()).toContain("The app is removed.");
    expect(existsSync(mac.app)).toBe(false);
    await expect(run("open", ["-g", `${scheme}://callback?a`])).rejects.toThrow();
  });

  test("closing the window takes the app away too", async () => {
    const mac = home(`lidl-fi-mac-closed-${process.pid}`);
    await until("the app", () => mac.said().includes("Ready."));
    expect(existsSync(mac.app)).toBe(true);
    mac.close();
    await until("nothing left", () => !existsSync(mac.app));
  });
});

test.runIf(process.platform === "linux")("on another computer it says so, and does nothing", async () => {
  await expect(run("/bin/sh", ["-c", macScript("https://mine.example")], { env: { PATH: process.env["PATH"], HOME: "/nonexistent" } })).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining("only on a Mac") });
});

test("half a download runs nothing", async () => {
  const text = macScript("https://mine.example");
  expect(text.trimEnd().split("\n").at(-1)).toBe("main");
  expect(text.split("\n").filter((line) => /^\S/.test(line) && !line.startsWith("#") && !["main() {", "}", "main", "END"].includes(line)).filter((line) => !/^(on open location|end open location)/.test(line))).toEqual([]);
  if (process.platform === "win32") return;
  const half = text.slice(0, text.lastIndexOf("}\nmain"));
  await expect(run("/bin/sh", ["-c", half], { env: { HOME: "/nonexistent" } })).rejects.toThrow(/[Ss]yntax error/);
});
