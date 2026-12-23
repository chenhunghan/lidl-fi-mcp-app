/** The program's own pages: one question each, nothing from elsewhere, and no scripts but the two here. */
import { createHash } from "node:crypto";

export type Language = "fi" | "en";

/** Finnish when the browser prefers it to English, else English. */
export function languageOf(acceptLanguage: string | null): Language {
  const wanted = (acceptLanguage ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...rest] = part.trim().toLowerCase().split(";");
      const q = rest.find((r) => r.trim().startsWith("q="));
      return { tag: tag.split("-")[0], q: q ? Number(q.trim().slice(2)) : 1 };
    })
    .filter(({ tag, q }) => (tag === "fi" || tag === "en") && q > 0)
    .sort((a, b) => b.q - a.q);
  return wanted[0]?.tag === "fi" ? "fi" : "en";
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const STYLE = `
:root { color-scheme: light dark; --main: #6b4a12; --on-main: #fff; --bg: #f8f3e9; --around: #ece7dd; --field: #fff;
  --fg: #16181d; --soft: #454b57; --line: #7a8291; --bad: #a4161a; --note: #ffe9a8; --on-note: #4a3800; }
@media (prefers-color-scheme: dark) { :root { --main: #e2c48c; --on-main: #2a1c04; --bg: #1c1914; --around: #100e0b;
  --field: #2a261f; --fg: #eef0f4; --soft: #bac1ce; --line: #8790a0; --bad: #ff9a94; --note: #4d3c00; --on-note: #ffedb8; } }
* { box-sizing: border-box; }
/* Sizes in rem follow the text size people set in their browser, or on their iPhone */
@media (hover: none) { @supports (font: -apple-system-body) { html { font: -apple-system-body; } } }
body { margin: 0; background: var(--bg); color: var(--fg); font-size: 1.0625rem; line-height: 1.45;
  font-family: ui-rounded, "SF Pro Rounded", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { display: flex; flex-direction: column; max-width: 27.5rem; margin: 0 auto; padding: clamp(28px, 8vh, 64px) 24px 32px; }
form { display: contents; }
h1 { font-size: 1.75rem; line-height: 1.2; letter-spacing: -0.01em; margin: 0; text-wrap: balance; overflow-wrap: anywhere; }
p { margin: 12px 0 0; color: var(--soft); text-wrap: pretty; overflow-wrap: anywhere; }
b { color: var(--fg); }
a { color: inherit; }
ol { margin: 14px 0 0; padding-left: 1.5em; color: var(--soft); } li { margin: 8px 0; padding-left: 4px; overflow-wrap: anywhere; }
li a { display: inline-block; padding: 4px 0; color: var(--fg); font-weight: 600; }
.fields { margin-top: 22px; display: grid; gap: 14px; }
label { display: block; margin-bottom: 6px; font-weight: 600; }
input { width: 100%; min-height: 3.4rem; padding: 8px 16px; border: 1.5px solid var(--line); border-radius: 16px;
  background: var(--field); color: var(--fg); font: inherit; font-size: 1.1875rem; }
input[aria-invalid] { border: 2.5px solid var(--bad); }
/* For password managers: which PIN this is. Not display: none, which some of them skip */
input.whose { position: absolute; width: 1px; height: 1px; min-height: 0; padding: 0; border: 0; opacity: 0; pointer-events: none; }
.error { margin: 14px 0 0; color: var(--bad); font-weight: 600; }
.warn { margin-top: 16px; padding: 12px 16px; border-radius: 16px; background: var(--note); color: var(--on-note); }
.say { margin-top: 14px; padding: 14px 16px; border-radius: 18px 18px 18px 5px; background: var(--field); color: var(--fg); font-size: 1.125rem; user-select: all; }
.pick { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 3.6rem;
  padding: 10px 18px; border: 2px solid transparent; border-radius: 16px; background: var(--field); color: var(--fg); text-align: left;
  text-decoration: none; font: inherit; font-size: 1.1875rem; font-weight: 600; cursor: pointer; overflow-wrap: anywhere; }
.pick::after { content: ""; flex: none; width: 9px; height: 9px; border: solid var(--line); border-width: 2.5px 2.5px 0 0; transform: rotate(45deg); }
.pick small { display: block; font-size: 1rem; font-weight: 400; color: var(--soft); }
.tick { width: 60px; height: 60px; margin: 8px 0 22px; border-radius: 50%; background: var(--main); display: grid; place-items: center; }
.tick::after { content: ""; width: 13px; height: 25px; border: solid var(--on-main); border-width: 0 5px 5px 0; transform: translateY(-4px) rotate(45deg); }
@media (forced-colors: active) { .tick { display: none; } }
:focus-visible { outline: 3px solid var(--main); outline-offset: 2px; }
.end { margin-top: 26px; display: grid; gap: 6px; }
.go { display: grid; place-items: center; width: 100%; min-height: 3.5rem; padding: 8px 20px; border: 2px solid transparent; border-radius: 99px;
  background: var(--main); color: var(--on-main); text-align: center; text-decoration: none; font: inherit; font-size: 1.1875rem; font-weight: 700; cursor: pointer; }
.quiet { display: grid; place-items: center; width: 100%; min-height: 2.75rem; margin: 0; padding: 0; border: 0; background: none; color: var(--soft);
  text-align: center; text-decoration: underline; text-underline-offset: 3px; font: inherit; font-size: 1rem; cursor: pointer; }
.end + form .quiet { margin-top: 6px; }
/* A button whose answer is on its way (BUSY_SCRIPT): its own words stay in their place, unseen, so it keeps its size and its name */
button[aria-disabled] { position: relative; cursor: progress; } .was { opacity: 0; }
.busy { position: absolute; inset: 0; display: flex; flex-wrap: wrap; place-content: center; align-items: center; gap: 0 0.6em;
  /* However large the text is set, a long word fits a phone */ font-size: min(1em, 10vw); }
@media (prefers-reduced-motion: no-preference) {
  .busy::before { content: ""; flex: none; width: 1em; height: 1em; border: 2.5px solid; border-right-color: transparent; border-radius: 50%; animation: turn 1s linear infinite; }
  @keyframes turn { to { transform: rotate(1turn); } }
}
.told { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); }
.still { margin: 6px 0; font-size: 1rem; text-align: center; }
details.quiet { display: block; text-decoration: none; } details.quiet summary { min-height: 2.75rem; display: grid; place-items: center; list-style: none; cursor: pointer;
  text-decoration: underline; text-underline-offset: 3px; }
details.quiet summary::-webkit-details-marker { display: none; }
details.quiet p { margin: 0 0 10px; text-align: left; font-size: 1rem; }
@media (min-width: 600px) and (min-height: 620px) {
  body { background: var(--around); min-height: 100vh; display: grid; place-items: center; }
  main { width: min(25rem, 100% - 48px); min-height: 35rem; margin: 24px; padding: 36px 30px 24px; border-radius: 28px; background: var(--bg); }
  .end { margin-top: auto; padding-top: 26px; }
}
`;

/** Read out with the page's error, and it gets the cursor */
const WRONG = ` aria-invalid="true" aria-describedby="error" autofocus`;

/** The only field on its page. `wrong`: the page's error is about it. */
export function field(name: string, label: string, wrong: boolean): string {
  return `<div class="fields"><div><label for="${name}">${escapeHtml(label)}</label><input id="${name}" name="${name}" autocomplete="off" spellcheck="false" required${wrong ? WRONG : ""}></div></div>`;
}

/**
 * The server's PIN. The hidden name says which PIN it is: all servers of one
 * Cloudflare account are one site to a password manager.
 */
export function pinField(label: string, digits: boolean, wrong: boolean): string {
  return `<div class="fields"><input class="whose" name="username" value="PIN for Lidl" autocomplete="username" readonly tabindex="-1" aria-hidden="true"><div><label for="pin">${escapeHtml(label)}</label><input id="pin" name="pin" type="password" autocomplete="current-password" required${digits ? ` inputmode="numeric"` : ""}${wrong ? WRONG : ""}></div></div>`;
}

/** A line that leads to a page of its own. */
export function pick(label: string, small: string | undefined, href: string): string {
  return `<a class="pick" href="${escapeHtml(href)}"><span>${escapeHtml(label)}${small ? `<small>${escapeHtml(small)}</small>` : ""}</span></a>`;
}

/**
 * The main button that copies a text and then goes on. Where a browser doesn't
 * copy, it selects the text, which is on the page as `.say`, and the next press goes on.
 */
export function copyButton(words: { copy: string; copied: string; copiedByHand: string }, text: string, href: string): string {
  return `<a class="go" href="${escapeHtml(href)}" data-copy="${escapeHtml(text)}" data-copied="${escapeHtml(words.copied)}" data-by-hand="${escapeHtml(words.copiedByHand)}">${escapeHtml(words.copy)}</a>`;
}
const COPY = `document.querySelector("a[data-copy]").addEventListener("click",function(e){var b=this;if(b.done)return;e.preventDefault();b.setAttribute("aria-live","polite");new Promise(function(r){r(navigator.clipboard.writeText(b.dataset.copy))}).then(function(){b.textContent=b.dataset.copied;setTimeout(function(){location.href=b.href},500)},function(){b.done=1;b.textContent=b.dataset.byHand;getSelection().selectAllChildren(document.querySelector(".say"))})})`;

/**
 * On every page with a form: the pressed button says that its answer is on its
 * way, and a second press sends nothing. The words are the button's own
 * `data-busy` (see `takesLong`) or the page's. A screen reader hears them once,
 * from a status beside the button, whose name stays as it was. Not `disabled`:
 * that would lose the focus and the button's value. Without scripts, and after
 * the browser's Back or Stop, it's a button like any other.
 */
const BUSY_SCRIPT = `
(() => {
  const statuses = new Map();
  const { navigation } = window;
  let sent, late, stuck;
  const element = (name, className) => Object.assign(document.createElement(name), { className });
  const restore = () => {
    clearTimeout(late);
    clearTimeout(stuck);
    if (!sent) return;
    const { button, was, status } = sent;
    sent = undefined;
    button.removeAttribute("aria-disabled");
    button.replaceChildren(...was.childNodes);
    status.className = "told";
    status.textContent = "";
  };
  for (const button of document.querySelectorAll("form button")) {
    const status = element("p", "told");
    status.setAttribute("role", "status");
    button.after(status);
    statuses.set(button, status);
  }
  addEventListener("submit", (event) => {
    if (sent) return event.preventDefault();
    const button = event.submitter ?? event.target.querySelector("button");
    const { busy = document.body.dataset.busy, still } = button.dataset;
    const status = statuses.get(button), was = element("span", "was"), now = element("span", "busy");
    was.append(...button.childNodes);
    now.setAttribute("aria-hidden", "true");
    now.textContent = status.textContent = busy;
    button.append(was, now);
    button.setAttribute("aria-disabled", "true");
    sent = { button, was, status };
    if (still) late = setTimeout(() => {
      status.className = "still";
      status.textContent = still;
    }, 8000);
    // An older browser doesn't tell when the person stops the page
    if (!navigation) stuck = setTimeout(restore, 30000);
  });
  addEventListener("pageshow", restore);
  navigation?.addEventListener("navigateerror", restore);
})();
`;

/** For a `<button`: what it says while its answer is on its way, and beside it if that takes more than 8 seconds. */
export const takesLong = (busy: string, still: string): string => ` data-busy="${escapeHtml(busy)}" data-still="${escapeHtml(still)}"`;

/** The sign for something that went well */
export const TICK = `<div class="tick"></div>`;

/** Details on request: a quiet question that opens a short answer. `answer` is trusted HTML. */
export function ask(question: string, answer: string): string {
  return `<details class="quiet"><summary>${escapeHtml(question)}</summary><p>${answer}</p></details>`;
}

export interface PageOptions {
  language: Language;
  /** The page's one heading, plain text */
  title: string;
  /** Trusted HTML under the heading */
  body?: string;
  /** What went wrong, plain text: under the heading, and first in the tab's title */
  error?: string;
  /** Trusted HTML above the heading, such as TICK */
  above?: string;
  status?: number;
  /** Goes on to this address by itself, at once: a wait that can't be stopped fails WCAG 2.2.1. */
  next?: string;
  /** Whether it has a copyButton */
  copies?: boolean;
}

const ERROR = { en: "Error", fi: "Virhe" } satisfies Record<Language, string>;
const ONE_MOMENT = { en: "One moment…", fi: "Hetki…" } satisfies Record<Language, string>;

export function page(o: PageOptions): Response {
  const title = escapeHtml(o.title);
  const wrong = o.error ? `<p class="error" id="error" role="alert">${escapeHtml(o.error)}</p>` : "";
  const scripts = [...(o.body?.includes("<form") ? [BUSY_SCRIPT] : []), ...(o.copies ? [COPY] : [])];
  const allowed = scripts.length ? ` script-src ${scripts.map((s) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`).join(" ")};` : "";
  const html = `<!doctype html><html lang="${o.language}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">${o.next === undefined ? "" : `\n<meta http-equiv="refresh" content="0;url=${escapeHtml(o.next)}">`}
<title>${o.error ? `${ERROR[o.language]}: ` : ""}${title}</title><style>${STYLE}</style></head>
<body data-busy="${ONE_MOMENT[o.language]}"><main>${o.above ?? ""}<h1>${title}</h1>${wrong}${o.body ?? ""}</main>${scripts.map((s) => `<script>${s}</script>`).join("")}</body></html>`;
  return new Response(html, {
    status: o.status ?? 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none';${allowed} style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      // Forms need an Origin to check, and other sites get no address
      "Referrer-Policy": "same-origin",
    },
  });
}
