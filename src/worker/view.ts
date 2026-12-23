/** What every page needs: the person's language, its words, and who's asking. */
import packageJson from "../../package.json" with { type: "json" };
import { ask, languageOf, page, type Language, type PageOptions } from "../html.js";
import type { Env } from "./env.js";
import { hash } from "./keys.js";
import { type Words, WORDS } from "./words.js";

export interface View {
  env: Env;
  language: Language;
  w: Words;
  show(options: Omit<PageOptions, "language">): Response;
}

export function view(request: Request, env: Env): View {
  const language = languageOf(request.headers.get("Accept-Language"));
  return { env, language, w: WORDS[language], show: (options) => page({ language, ...options }) };
}

export const list = (items: string[]): string => `<ol>${items.map((i) => `<li>${i}</li>`).join("")}</ol>`;
export const quietLink = (href: string, text: string): string => `<a class="quiet" href="${href}">${text}</a>`;
export const goLink = (href: string, text: string): string => `<a class="go" href="${href}">${text}</a>`;
export const whoMade = ({ w }: View): string => ask(w.whoMade, w.unofficial(packageJson.version));

/** Who's asking, for the limits: a hash of the address. Of an IPv6 one the first half, which is what one connection has. */
export function addressOf(request: Request): string {
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  return hash(network(ip)).toString("base64url").slice(0, 22);
}
export function network(ip: string): string {
  if (!ip.includes(":")) return ip;
  const four = /^::ffff:(\d+(?:\.\d+){3})$/i.exec(ip)?.[1];
  if (four) return four;
  const [head = "", tail] = ip.toLowerCase().split("::");
  const [left, right] = [head, tail ?? ""].map((part) => (part ? part.split(":") : []));
  const zeros = Array<string>(Math.max(0, 8 - (left?.length ?? 0) - (right?.length ?? 0))).fill("0");
  return [...(left ?? []), ...(tail === undefined ? [] : zeros), ...(right ?? [])]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}

const COOKIE_AGE = 900;
/** Only for this server, only with HTTPS, not for scripts, and not sent along by other sites. */
export const cookie = (name: string, value: string, seconds = COOKIE_AGE): string => `__Host-${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;
export const readCookie = (request: Request, name: string): string =>
  (request.headers.get("Cookie") ?? "")
    .split(/; */)
    .find((c) => c.startsWith(`__Host-${name}=`))
    ?.slice(name.length + 8) ?? "";

/** Whether a form comes from a page of this server. Browsers say it on every form; without it, only their own word for it counts. */
export function ours(request: Request): boolean {
  const from = request.headers.get("Origin");
  return from === null ? request.headers.get("Sec-Fetch-Site") === "same-origin" : from === new URL(request.url).origin;
}
