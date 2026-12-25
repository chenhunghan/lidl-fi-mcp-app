/** A refusal whose page is lost, by both ways that a request goes out. */
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, test } from "vitest";
import { send } from "../src/lidl/http.js";
import { MOST_BYTES, NoAnswer } from "../src/lidl/send.js";
import { fetchOnce } from "../src/worker/fetch-once.js";
import { later } from "./support/setup.js";

async function answering(answer: (res: ServerResponse) => void): Promise<string> {
  const server = createServer((_, res) => answer(res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env["FAKE_LIDL"] = origin;
  later(() => {
    delete process.env["FAKE_LIDL"];
    server.closeAllConnections();
    server.close();
  });
  return origin;
}

const HEADERS = { "Content-Type": "text/html", "Retry-After": "60" };
const LOST: [string, (res: ServerResponse) => void][] = [
  ["breaks off", (res) => (res.write("half"), setTimeout(() => res.destroy(), 20))],
  ["is too long", (res) => res.end("x".repeat(MOST_BYTES + 1))],
];

describe.each([
  ["on a computer", () => (url: URL) => send("GET", url, {})],
  ["on Cloudflare", (origin: string) => (path: URL) => ((url) => fetchOnce("GET", url, {}))(new URL(path.pathname, origin))],
])("%s", (_, way) => {
  test.each(LOST)("a refusal is one as soon as it begins, also when its page %s", async (_, lose) => {
    for (const status of [403, 429]) {
      const ask = way(await answering((res) => lose(res.writeHead(status, HEADERS))));
      expect(await ask(new URL("https://service.example/x"))).toEqual({ status, type: "text/html", retryAfter: "60", body: "" });
    }
  });

  test.each(LOST)("nothing else is an answer when its page %s", async (_, lose) => {
    for (const status of [200, 500]) {
      const ask = way(await answering((res) => lose(res.writeHead(status, HEADERS))));
      await expect(ask(new URL("https://service.example/x"))).rejects.toBeInstanceOf(NoAnswer);
    }
  });
});
