/** `/authorize`: an assistant wants to be connected. One page says which one, and takes the PIN. */
import { AuthorizationError, type AuthRequest } from "@cloudflare/workers-oauth-provider";
import { ask, escapeHtml, pinField, TICK } from "../html.js";
import { assistantAt, trusted } from "./assistants.js";
import { type Env, mine } from "./env.js";
import { hash, randomId } from "./keys.js";
import { type Connecting, LIMITS, type PinAnswer } from "./vault.js";
import { addressOf, cookie, goLink, quietLink, readCookie, type View, view } from "./view.js";

/** Plenty for a person, little for a script */
const PAGES = { most: 20, ms: 15 * 60_000 };
const nameOf = (id: string) => `connect-${id}`;
const minutes = (ms: number) => Math.ceil(ms / 60_000);

export async function authorize(request: Request, env: Env): Promise<Response> {
  const v = view(request, env);
  if (request.method === "POST") return answer(request, v);
  // Before reading it: an app's address can make the library fetch that address
  const allowed = await mine(env).allow({ what: `pages ${addressOf(request)}`, ...PAGES });
  if (!allowed.ok) return say(v, v.w.tooMany, v.w.tryAgainIn(minutes(allowed.waitMs)), 429);

  let asked: AuthRequest;
  try {
    asked = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch (err) {
    if (err instanceof AuthorizationError && err.redirectTo && trusted(err.redirectUri ?? "")) return Response.redirect(err.redirectTo, 302);
    return say(v, v.w.incomplete, v.w.startFromAssistant, 400);
  }
  const { clientDomain, clientName, redirectHost, redirectIsLoopback } = await env.OAUTH_PROVIDER.describeConsent(asked);
  const known = assistantAt(asked.redirectUri);
  const browser = randomId();
  // A registered app's name is whatever it said. Only a domain is verified
  const what: Connecting = { request: asked, browser: hash(browser).toString("base64url"), who: { ...(known && { known }), name: clientDomain ?? clientName, host: redirectHost, ownComputer: redirectIsLoopback } };
  const id = await mine(env).connecting(what);
  const res = question(v, id, what.who);
  res.headers.append("Set-Cookie", cookie(nameOf(id), browser));
  return res;
}

async function answer(request: Request, v: View): Promise<Response> {
  const { env, w } = v;
  const form = await request.formData().catch(() => undefined);
  const id = String(form?.get("id") ?? "");
  const browser = /^[\w-]{22}$/.test(id) ? readCookie(request, nameOf(id)) : "";
  const what = browser ? await mine(env).connection(id, hash(browser).toString("base64url")) : undefined;
  if (!form || !what) return say(v, browser ? w.finished : w.tooOld, browser ? w.finishedMore : w.startFromAssistant, browser ? 409 : 400);
  const pin = await mine(env).checkPin(String(form.get("pin") ?? ""), addressOf(request));
  if (!pin.ok) return question(v, id, what.who, pin);
  // Two presses can both get here. The first one connects it
  if (!(await mine(env).connected(id))) return say(v, w.finished, w.finishedMore, 409);

  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({ request: what.request, userId: "owner", metadata: {}, scope: what.request.scope, props: {} });
  const back = what.who.known ?? (what.who.ownComputer ? w.yourApp : what.who.host);
  // A page that goes on by itself, not a redirect: after a form, browsers hold every further hop against form-action
  const res = v.show({ title: w.connected, above: TICK, next: redirectTo, body: `<p>${escapeHtml(w.goingBack(back))}</p><div class="end">${goLink(escapeHtml(redirectTo), escapeHtml(w.goTo(back)))}</div>` });
  res.headers.append("Set-Cookie", cookie(nameOf(id), "", 0));
  return res;
}

function question(v: View, id: string, who: Connecting["who"], refused?: Exclude<PinAnswer, { ok: true }>): Response {
  const { env, w } = v;
  // The name is the one we know its address by, never only what an app calls itself
  const itself = who.known ? "" : escapeHtml(w.callsItself(who.name.slice(0, 60)));
  const why = who.known || who.ownComputer ? `<p>${itself}${w.onlyIfAsked}</p>` : `<p class="warn">${w.unknownApp}${itself}${w.onlyIfSettingUp}</p>`;
  return v.show({
    title: w.letUse(who.known ?? (who.ownComputer ? w.appHere : who.host)),
    ...(refused && { error: pinProblem(v, refused), status: 400 }),
    body: `<p>${w.canDo}</p>${why}<form method="post" action="/authorize"><input type="hidden" name="id" value="${id}">${pinInput(env, w.pin, refused)}<div class="end"><button class="go">${w.allow}</button>${refused ? forgotPin(v) : quietLink("/no", w.no)}</div></form>`,
  });
}

/** "No" is a link, so it changes nothing: what was asked runs out by itself, and needs the PIN. */
export function declined(request: Request, env: Env): Response {
  const v = view(request, env);
  return say(v, v.w.notConnected, v.w.close, 200);
}

const say = (v: View, title: string, text: string, status: number): Response => v.show({ title, status, body: `<p>${escapeHtml(text)}</p>` });

// Also for the settings

/** Phones show digits only when the PIN has nothing else. */
export const pinInput = (env: Env, label: string, refused?: Exclude<PinAnswer, { ok: true }>): string => pinField(label, /^\d+$/.test(env.OWNER_PIN ?? ""), refused?.why === "wrong");
export const forgotPin = ({ w }: View): string => ask(w.forgotPin, w.newPin);
export function pinProblem({ w }: View, refused: Exclude<PinAnswer, { ok: true }>): string {
  switch (refused.why) {
    case "unset":
      return w.noPin;
    case "locked":
      return w.waitMinutes(minutes(refused.waitMs));
    case "locked-for-all":
      return w.waitHours(Math.ceil(refused.waitMs / 3_600_000));
    case "wrong":
      return w.wrongPin;
  }
}
export { LIMITS };
