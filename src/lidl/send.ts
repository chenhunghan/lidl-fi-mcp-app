/** One request to Lidl, sent once: a token or a coupon must never be sent twice. */
export type Method = "GET" | "POST" | "DELETE";
export type Send = (method: Method, url: URL, headers: Record<string, string>, body?: string) => Promise<Answer>;

export interface Answer {
  status: number;
  type: string;
  retryAfter: string | undefined;
  body: string;
}

/** Nobody knows whether Lidl got the request, or did what it asked. */
export class NoAnswer extends Error {
  constructor() {
    super("Lidl didn't answer");
  }
}

export const ANSWER_MS = 30_000;
export const MOST_BYTES = 8 * 1024 * 1024;

/** A no is one as soon as it begins, also when the rest is lost: Lidl mustn't be asked again in spite of it. */
export const isNo = (status: number): boolean => status === 403 || status === 429;
