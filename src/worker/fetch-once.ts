/**
 * One request to Lidl from Cloudflare. With "manual", fetch() doesn't follow an
 * answer elsewhere. But when a connection that was used before breaks off, it
 * sends a request without a body again, except a POST. For reading that does no
 * harm, and a change always gets a body.
 */
import { type Answer, ANSWER_MS, isNo, MOST_BYTES, NoAnswer, type Send } from "../lidl/send.js";

export const fetchOnce: Send = async (method, url, headers, body) => {
  const what = method === "DELETE" ? { headers: { ...headers, "Content-Type": "application/json" }, body: "{}" } : { headers, ...(body !== undefined && { body }) };
  // Not AbortSignal.timeout(): that would keep the object awake for all this time, also after the answer
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), ANSWER_MS);
  let no: Answer | undefined;
  try {
    const res = await fetch(url, { method, ...what, redirect: "manual", signal: late.signal });
    const start: Answer = { status: res.status, type: res.headers.get("Content-Type") ?? "", retryAfter: res.headers.get("Retry-After") ?? undefined, body: "" };
    if (isNo(res.status)) no = start;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      if ((size += chunk.length) > MOST_BYTES) throw new NoAnswer();
      chunks.push(chunk);
    }
    return { ...start, body: Buffer.concat(chunks).toString("utf8") };
  } catch {
    if (no) return no;
    throw new NoAnswer();
  } finally {
    clearTimeout(timer);
  }
};
