/** The program's own pages, for this computer only. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const MOST_BYTES = 64 * 1024;

export interface Ask {
  method: string;
  url: URL;
  language: string | null;
  /** Whether a form was sent from our own page */
  ours: boolean;
  form: URLSearchParams;
}
export type Pages = (ask: Ask) => Promise<Response>;

/** Serves them at an address that only this computer reaches. It doesn't keep the program running. */
export async function serve(pages: Pages): Promise<{ origin: string; close: () => void }> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const origin = `http://${host}`;
  server.on("request", (req, res) => {
    // Another name for this address means a website pointed its own domain here
    if (req.headers.host !== host) return void res.writeHead(403).end();
    answer(req, res, origin, pages).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end("Something went wrong. Ask your assistant to sign in again.");
    });
  });
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  return { origin, close };
}

async function answer(req: IncomingMessage, res: ServerResponse, origin: string, pages: Pages): Promise<void> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) if ((size += chunk.length) <= MOST_BYTES) chunks.push(chunk);
  if (size > MOST_BYTES) return void res.writeHead(413).end("That's too long.");
  // Joined, not resolved: resolving "//evil.example/paste" gives another host
  const url = new URL(origin + (req.url?.startsWith("/") ? req.url : "/"));
  const response = await pages({
    method: req.method ?? "GET",
    url,
    language: req.headers["accept-language"] ?? null,
    ours: req.method === "POST" && req.headers.origin === origin,
    form: new URLSearchParams(Buffer.concat(chunks).toString("utf8")),
  });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}
