/**
 * The server in a person's own Cloudflare account. `/mcp` is for assistants,
 * behind OAuth; `/authorize` asks for the PIN before one is connected. `/` is the
 * one address that people need: it leads to the sign-in at Lidl (`/lidl`) while
 * nothing is saved, and then shows how to connect an assistant. `/settings`
 * has the rest. Nothing is logged.
 */
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { authorize, declined } from "./authorize.js";
import { type Env, mine } from "./env.js";
import { grantOf, refreshTokenOf } from "./grants.js";
import { landing } from "./landing.js";
import { macScript } from "./mac.js";
import { museGuide } from "./muse.js";
import { GRANT } from "./object.js";
import { ownPages } from "./settings.js";
import { addressOf } from "./view.js";

export { LidlPlus } from "./object.js";

const DAY = 86_400;
const HOUR_MS = 3_600_000;

/**
 * Each app that registers is a write to KV, and the free plan has 1,000 a day,
 * which renewing the connections needs too. A person connects a few.
 */
async function tooManyApps(request: Request, env: Env): Promise<Response | undefined> {
  const allowed = await mine(env).allow({ what: `apps ${addressOf(request)}`, most: 5, ms: HOUR_MS }, { what: "apps", most: 10, ms: HOUR_MS });
  if (!allowed.ok) return Response.json({ error: "too_many_requests", error_description: "Too many apps were registered" }, { status: 429, headers: { "Retry-After": String(Math.ceil(allowed.waitMs / 1000)) } });
  return undefined;
}

type Handler = ExportedHandler<Env> & { fetch: NonNullable<ExportedHandler<Env>["fetch"]> };

const mcp: Handler = {
  async fetch(request, env, ctx) {
    const grant = grantOf((ctx as ExecutionContext & { auth?: { token?: string } }).auth?.token) ?? "";
    // The object needs none of the assistant's other headers, least of all its token
    const headers = new Headers({ [GRANT]: grant });
    for (const name of ["Accept", "Content-Type", "MCP-Protocol-Version", "MCP-Session-Id", "Last-Event-ID"]) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    const answer = await mine(env).fetch(new Request(request.url, { method: request.method, headers, body: request.body }));
    if (answer.status !== 401) return answer;
    return Response.json({ error: "invalid_token", error_description: "This app was disconnected" }, { status: 401, headers: { "WWW-Authenticate": 'Bearer error="invalid_token"' } });
  },
};

const pages: Handler = {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url);
    if (pathname === "/authorize") return authorize(request, env);
    if (pathname === "/settings" || pathname === "/lidl" || pathname.startsWith("/lidl/")) return ownPages(request, env);
    if (request.method === "GET") {
      if (pathname === "/") return landing(request, env);
      if (pathname === "/no") return declined(request, env);
      const text = pathname === "/mac" ? macScript(origin) : pathname === "/muse.md" ? museGuide(origin) : undefined;
      if (text !== undefined) return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
    }
    return new Response("Not found", { status: 404 });
  },
};

/** Tokens are bound to the address that an assistant connects to, so there's one provider for each. */
const providers = new Map<string, OAuthProvider<Env>>();
function providerFor(origin: string): OAuthProvider<Env> {
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>({
      apiRoute: "/mcp",
      apiHandler: mcp,
      defaultHandler: pages,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      clientIdMetadataDocumentEnabled: true,
      // A kept copy is a write to KV for each address of a document, and anyone can make up addresses
      clientIdMetadataDocumentFallback: false,
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
      // A connection stays while it's used
      refreshTokenTTL: 60 * DAY,
      refreshTokenIdleTTL: 60 * DAY,
      // It would write each refusal to the log
      onError: () => undefined,
    });
    if (providers.size > 8) providers.clear();
    providers.set(origin, provider);
  }
  return provider;
}

/** `npm run dev`: the only place without HTTPS */
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** The address goes into a script (mac.ts) and texts to copy */
const PLAIN = /^[a-z0-9.-]+$|^\[::1\]$/;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // workers.dev answers without HTTPS too, and then anyone on the way could read the PIN
    if (url.protocol === "http:" && !LOCAL.has(url.hostname)) {
      url.protocol = "https:";
      return Response.redirect(url.href, 308);
    }
    if (!PLAIN.test(url.hostname)) return new Response("Not found", { status: 404 });
    if (request.method === "POST" && url.pathname === "/register") {
      const refused = await tooManyApps(request, env);
      if (refused) return refused;
    }
    if (request.method === "POST" && url.pathname === "/token") {
      const grant = grantOf(await refreshTokenOf(request));
      if (grant && (await mine(env).areDisconnected([grant]))[0]) return Response.json({ error: "invalid_grant", error_description: "This app was disconnected" }, { status: 400 });
    }
    return providerFor(url.origin).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
