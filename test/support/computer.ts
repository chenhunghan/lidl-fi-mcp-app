/** A person's computer: the built command, with a home folder of its own, an imitated Lidl, and a browser that only writes down what it's told to open. */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client, type ClientOptions } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { FakeLidl } from "../emulator/lidl.js";
import { later, openStore, OWNER, temporaryFolder, until } from "./setup.js";

export const COMMAND = resolve("dist/index.js");

export async function computer({ signedIn = true }: { signedIn?: boolean } = {}) {
  const lidl = await new FakeLidl().start();
  later(() => lidl.stop());
  const home = temporaryFolder();
  const folder = join(home, ".lidl-fi-mcp-app");
  const [bin, log] = [join(home, "bin"), join(home, "opened.txt")];
  mkdirSync(bin);
  const script = (name: string, text: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  for (const name of ["open", "xdg-open"]) script(name, `printf '%s\\n' "$1" >> '${log}'`);
  // The real one would claim Lidl's addresses on the computer that runs the tests
  script("osacompile", "exit 1");
  if (signedIn) {
    mkdirSync(folder);
    openStore(folder).signIn({ owner: OWNER, refresh: "first-refresh", access: null, expires: 0 });
  }
  const env: Record<string, string> = {
    PATH: `${bin}:${process.env["PATH"]}`,
    HOME: home,
    TMPDIR: home,
    NODE_OPTIONS: `--import=${resolve("test/support/offline.mjs")}`,
    FAKE_LIDL: lidl.url,
  };
  const opened = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  const start = (args: string[] = []): ChildProcessWithoutNullStreams => {
    const child = spawn(process.execPath, [COMMAND, ...args], { env });
    later(() => child.kill("SIGKILL"));
    return child;
  };
  return {
    lidl,
    home,
    folder,
    opened,
    start,
    /** As in a terminal */
    run: (args: string[]) =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
        const child = start(args);
        let [stdout, stderr] = ["", ""];
        child.stdout.on("data", (d) => (stdout += d));
        child.stderr.on("data", (d) => (stderr += d));
        child.once("close", (code) => done({ code, stdout, stderr }));
      }),
    async assistant(options?: ClientOptions): Promise<Client> {
      const client = new Client({ name: "test", version: "1" }, options);
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [COMMAND], env, stderr: "pipe" }));
      later(() => client.close().catch(() => undefined));
      return client;
    },
    /** The person signs in at the page that has opened, by hand */
    async person(): Promise<string> {
      const url = await until("a page to open", () => opened().at(-1));
      const byHand = url.replace("/start?", "/by-hand?");
      const to = (await fetch(url.replace("/start?", "/lidl?"), { redirect: "manual" })).headers.get("location") ?? "";
      const res = await fetch(byHand, { method: "POST", headers: { Origin: new URL(url).origin }, body: new URLSearchParams({ address: lidl.signInAt(to) }) });
      return res.text();
    },
  };
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const { content } = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
  return content[0]?.text ?? "";
}
