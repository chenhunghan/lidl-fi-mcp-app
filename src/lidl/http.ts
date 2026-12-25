/**
 * One request from a person's own computer. Not fetch(): in Node.js it sends a
 * request again by itself after some answers (421).
 */
import { request } from "node:https";
import { ANSWER_MS, isNo, MOST_BYTES, NoAnswer, type Send } from "./send.js";

export const send: Send = (method, url, headers, body) =>
  new Promise((resolve, reject) => {
    let fail = () => reject(new NoAnswer());
    const req = request(url.href, {
      method,
      headers: { ...headers, ...(body !== undefined && { "Content-Length": String(Buffer.byteLength(body)) }) },
      signal: AbortSignal.timeout(ANSWER_MS),
      // One connection for each request: nothing is kept open between them
      agent: false,
    });
    req.once("response", (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const start = { status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), retryAfter: res.headers["retry-after"], body: "" };
      if (isNo(start.status)) fail = () => resolve(start);
      res.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        if ((size += chunk.length) <= MOST_BYTES) return;
        // First, or "end" could still pass off what has come so far as the whole answer
        fail();
        req.destroy();
      });
      res.once("end", () => resolve({ ...start, body: Buffer.concat(chunks).toString("utf8") }));
      // An answer that breaks off ends with "close" only
      res.once("close", () => fail()).once("error", () => fail());
    });
    // Without "close", an answer that is neither would be waited for forever (101)
    req.once("error", () => fail()).once("close", () => fail());
    req.end(body);
  });
