/** `/lidl`: signing in at Lidl from a computer (way-in.ts), and signing out. Always behind the PIN (settings.ts). */
import { ask, copyButton, escapeHtml, pick, TICK } from "../html.js";
import { RETURN_SCHEME } from "../lidl/auth.js";
import { byHandPage, failedPage, refusedPage, stoppedPage } from "../signin/pages.js";
import { mine } from "./env.js";
import { macLine } from "./mac.js";
import { connected, press } from "./settings.js";
import { goLink, quietLink, type View } from "./view.js";
import { type Answer, signInAddress } from "./way-in.js";

const LINKS = { start: "/lidl?show=start", lidl: "/lidl/go", byHand: "/lidl/back" };

export const isPhone = (request: Request): boolean => request.headers.get("Sec-CH-UA-Mobile") === "?1" || /iPhone|Android|Mobile/.test(request.headers.get("User-Agent") ?? "");
const isMac = (request: Request): boolean => /Macintosh/.test(request.headers.get("User-Agent") ?? "");

/** Signing in can't end on a phone, so this comes before the PIN. Signing out and deleting work there. */
export const onComputer = ({ show, w }: View, origin: string, saved: boolean): Response =>
  show({ title: w.computerFirst, body: `<p>${w.computerWhy}</p><p class="say">${escapeHtml(signInAddress(origin, saved))}</p>${saved ? `<div class="end">${quietLink("/", w.connectOne)}</div>` : ""}` });

export async function lidlPages(request: Request, v: View, form: FormData | undefined): Promise<Response> {
  const { pathname, search, searchParams, origin } = new URL(request.url);
  const { env, language, w } = v;
  const show = searchParams.get("show");
  const { signedIn, saved } = await mine(env).state();
  if (!form && isPhone(request) && (pathname !== "/lidl" || !saved || show === "start")) return onComputer(v, origin, saved);
  if (pathname === "/lidl/go") {
    const address = await mine(env).lidlAddress();
    return address ? new Response(null, { status: 302, headers: { Location: address, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } }) : noneOpen(v);
  }
  if (pathname === "/lidl/back") {
    // From the helper app, or pasted. The app's scheme is put back, and way-in.ts looks at the rest
    const address = form ? String(form.get("address") ?? "") : `${RETURN_SCHEME}://callback${search}`;
    return ended(v, await mine(env).finishSignIn(address), form !== undefined);
  }
  if (pathname !== "/lidl") return new Response("Not found", { status: 404 });

  switch (form?.get("action")) {
    case "start":
      if ((await mine(env).startSignIn()) === "paused") return refusedPage(language);
      return Response.redirect(`${origin}/lidl?show=${isMac(request) ? "mac" : "hand"}`, 303);
    case "stop":
      await mine(env).stopSignIn();
      return stoppedPage(language);
    case "sign-out":
      await mine(env).signOut(false);
      return v.show({ title: w.signedOut, above: TICK, body: `${saved ? `<p>${w.receiptsStay}</p>` : ""}<div class="end">${goLink("/settings", w.back)}</div>` });
    case "delete":
      await mine(env).signOut(true);
      return v.show({ title: w.deleted, above: TICK, body: `<div class="end">${goLink("/settings", w.back)}${ask(w.deletedQuestion, w.deletedAnswer)}</div>` });
  }

  if (show === "mac" || show === "ready" || show === "hand") {
    if (!(await mine(env).lidlAddress())) return noneOpen(v);
    if (show === "hand") return byHandPage(language, LINKS);
    return show === "mac" ? macPage(v, origin) : readyPage(v);
  }
  if (show === "sign-out" && signedIn) return sure(v, w.signOutTitle, w.signOutWhy, "sign-out", w.signOut);
  if (show === "delete" && saved) return sure(v, w.deleteTitle, w.deleteWhy, "delete", w.deleteAll);
  if (saved && show !== "start") {
    return v.show({
      title: signedIn ? w.yourSignIn : w.yourReceipts,
      body: `${signedIn ? "" : `<p>${w.receiptsStay}</p>`}<div class="fields">${pick(w.signInAgain, undefined, LINKS.start)}${signedIn ? pick(w.signOut, undefined, "/lidl?show=sign-out") : ""}${pick(w.deleteAll, undefined, "/lidl?show=delete")}</div><div class="end">${quietLink("/settings", w.back)}</div>`,
    });
  }
  return v.show({
    title: w.mayIt,
    body: `<p>${w.what}</p><div class="end">${press("/lidl", "start", w.goOn, "go")}${press("/lidl", "stop", w.dont, "quiet")}${ask(w.nextQuestion, w.nextAnswer)}${ask(w.allowedQuestion, w.allowed)}</div>`,
  });
}

const sure = (v: View, title: string, why: string, action: string, label: string): Response =>
  v.show({ title, body: `<p>${why}</p><div class="end">${press("/lidl", action, label, "go")}${quietLink("/lidl", v.w.keep)}</div>` });

const macPage = ({ show, w }: View, origin: string): Response =>
  show({
    title: w.macTitle,
    copies: true,
    body: `<p>${w.macDo}</p><p class="say">${escapeHtml(macLine(origin))}</p><div class="end">${copyButton(w, macLine(origin), "/lidl?show=ready")}${ask(w.macWhat, w.macWhy)}${quietLink("/lidl?show=hand", w.handInstead)}</div>`,
  });

const readyPage = ({ show, w }: View): Response =>
  show({
    title: w.signInTitle,
    body: `<p>${w.signInEnd}</p><div class="end"><a class="go" href="${LINKS.lidl}" target="_blank" rel="noopener noreferrer">${w.signIn}</a>${ask(w.nothingHappened, w.nothingMore)}${quietLink("/lidl?show=mac", w.back)}</div>`,
  });

const noneOpen = ({ show, w }: View): Response => show({ title: w.noneOpen, status: 409, body: `<p>${w.noneOpenMore}</p><div class="end">${goLink("/lidl", w.startAgain)}</div>` });

async function ended(v: View, answer: Answer, pasted: boolean): Promise<Response> {
  const { language, w } = v;
  switch (answer) {
    case "done":
      if (!(await connected(v)).length) return v.show({ title: w.done, above: TICK, body: `<p>${w.doneNext}</p><div class="end">${goLink("/", w.connectOne)}</div>` });
      return v.show({ title: w.done, above: TICK, body: `<p>${w.doneMore}</p><p class="say">${w.example}</p><div class="end">${quietLink("/", w.connectOne)}</div>` });
    case "failed":
      return failedPage(language, LINKS);
    case "refused":
      return refusedPage(language);
    case "none":
      return noneOpen(v);
    case "older":
    case "not-that":
      return pasted ? byHandPage(language, LINKS, answer === "older" ? "older" : "notThat") : noneOpen(v);
  }
}
