/** An imitation of the parts of Lidl that this program talks to. It's stricter than the real one may be: it accepts a refresh token once. */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type Printed, PROMOTION, sumOf, ticket, VISITS } from "./receipts.js";

export interface Heard {
  method: string;
  host: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | string[] | undefined>;
  form: URLSearchParams;
  at: number;
}
interface Reply {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}

export interface FakeCoupon {
  id: string;
  promotionId: string;
  title: string;
  isActivated: boolean;
  type?: string;
  discount?: { title: string; description: string };
  /** Said only on the coupon's own page */
  isRedeemed?: boolean;
  validity?: { start: string; end: string };
}

const jwt = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub, n: randomBytes(4).toString("hex") })).toString("base64url")}.s`;
const json = (body: unknown, status = 200): Reply => ({ status, body: JSON.stringify(body) });

export class FakeLidl {
  heard: Heard[] = [];
  visits: Printed[] = structuredClone(VISITS);
  coupons: FakeCoupon[] = [
    { id: "c-coffee", promotionId: PROMOTION, title: "Kahvit", isActivated: false, type: "Standard", discount: { title: "-25 %", description: "" }, validity: { start: "2025-12-01T00:00:00Z", end: "2099-12-27T21:59:59Z" } },
    { id: "c-cheese", promotionId: "PROMO-cheese", title: "Juustot", isActivated: true, type: "Standard", discount: { title: "-1,00 €", description: "2 kpl" }, validity: { start: "2025-12-01T00:00:00Z", end: "2099-12-24T21:59:59Z" } },
  ];
  offers: Record<string, unknown>[] = [
    { id: "o1", title: "Joulukinkku", brand: "Kotimaista", category: "Liha", startValidityDate: "2025-12-18T00:00:00+00:00", startValidityDateUTC: "2025-12-17T22:00:00Z", endValidityDate: "2099-12-24T23:59:59+00:00", endValidityDateUTC: "2099-12-24T21:59:59Z", offerType: "StoreSpecialPriceDiscount", packaging: "n. 3 kg", pricePerUnit: "", priceBox: { largePartNumeric: 6.99, largePartString: "6.99", smallPartNumeric: 9.99, smallPartString: "9.99", strikethrough: true, discountMessage: "-30 %" } },
    { id: "o2", title: "Mandariini", category: "Hedelmät", startValidityDate: "2025-12-18T00:00:00+00:00", startValidityDateUTC: "2025-12-17T22:00:00Z", endValidityDate: "2099-12-24T23:59:59+00:00", endValidityDateUTC: "2099-12-24T21:59:59Z", offerType: "StorePercentageOnXUnitDiscount", packaging: "1 kg", priceBox: { largePartString: "-50 %", discountMessage: "2. tuote" } },
  ];
  home: unknown = { storeKey: "FI0601" };
  person = "person-1";
  size = 25;
  seconds = 3600;
  /** Refresh tokens that still work */
  refresh = new Set<string>(["first-refresh"]);
  access = new Set<string>();
  /** How many times each refresh token was used */
  renewals: string[] = [];
  /** Accept the token before the newest one too, as some servers do */
  lenient = false;
  /** An answer in place of the usual one; "hang up" breaks the connection */
  instead: (heard: Heard) => Reply | "hang up" | undefined | Promise<Reply | "hang up" | undefined> = () => undefined;
  /** Runs after a change was made and before it's answered */
  after: (heard: Heard) => "hang up" | undefined | Promise<"hang up" | undefined> = () => undefined;
  private codes = new Map<string, { challenge: string; state: string }>();
  private server: Server | undefined;
  url = "";

  /** Answers one request, asked under Lidl's own name */
  handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
    const url = new URL(req.url ?? "/", `https://${req.headers.host}`);
    const heard: Heard = { method: req.method ?? "", host: url.host, path: url.pathname, query: url.searchParams, headers: req.headers, form: new URLSearchParams(Buffer.concat(chunks).toString()), at: Date.now() };
    this.heard.push(heard);
    const reply = (await this.instead(heard)) ?? this.reply(heard);
    if (reply === "hang up" || (await this.after(heard)) === "hang up") return void req.socket.destroy();
    res.writeHead(reply.status ?? 200, { "Content-Type": "application/json", ...reply.headers });
    res.end(reply.body ?? "");
  };

  async start(): Promise<this> {
    this.server = createServer(this.handle);
    await new Promise<void>((done) => this.server?.listen(0, "127.0.0.1", done));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop(): void {
    this.server?.closeAllConnections();
    this.server?.close();
  }

  /** Keeps back the answers to these requests until the test calls what this returns */
  hold(path: RegExp): () => void {
    const { instead } = this;
    let go = () => {};
    const open = new Promise<void>((done) => (go = done));
    this.instead = async (h) => {
      if (path.test(h.path)) await open;
      return instead(h);
    };
    return go;
  }

  /** Requests, without those for signing in */
  asked = (path?: RegExp): Heard[] => this.heard.filter((h) => h.host !== "accounts.lidl.com" && (!path || path.test(h.path)));

  /** What the person does on Lidl's page: signs in, and is led to the app's address. */
  signInAt(authorize: string): string {
    const url = new URL(authorize);
    if (url.origin !== "https://accounts.lidl.com" || url.pathname !== "/connect/authorize" || url.searchParams.get("code_challenge_method") !== "S256") throw new Error(`Not Lidl's sign-in: ${authorize}`);
    const code = randomBytes(8).toString("hex");
    this.codes.set(code, { challenge: url.searchParams.get("code_challenge") ?? "", state: url.searchParams.get("state") ?? "" });
    return `${url.searchParams.get("redirect_uri")}?code=${code}&scope=openid&state=${url.searchParams.get("state")}&session_state=x`;
  }

  private tokens(): Reply {
    const refresh = `refresh-${randomBytes(8).toString("hex")}`;
    if (!this.lenient) this.refresh.clear();
    this.refresh.add(refresh);
    const access = jwt(this.person);
    this.access.add(access);
    return json({ access_token: access, refresh_token: refresh, expires_in: this.seconds, token_type: "Bearer" });
  }

  private reply(h: Heard): Reply {
    if (h.host === "accounts.lidl.com") {
      if (h.method !== "POST" || h.path !== "/connect/token" || h.headers.authorization !== `Basic ${Buffer.from("LidlPlusNativeClient:secret").toString("base64")}`) return json({ error: "invalid_client" }, 401);
      if (h.form.get("grant_type") === "refresh_token") {
        const token = h.form.get("refresh_token") ?? "";
        this.renewals.push(token);
        return this.refresh.has(token) ? this.tokens() : json({ error: "invalid_grant" }, 400);
      }
      const known = this.codes.get(h.form.get("code") ?? "");
      this.codes.delete(h.form.get("code") ?? "");
      const challenge = createHash("sha256").update(h.form.get("code_verifier") ?? "").digest("base64url");
      return known && known.challenge === challenge ? this.tokens() : json({ error: "invalid_grant" }, 400);
    }
    if (!this.access.has(String(h.headers.authorization).replace("Bearer ", ""))) return json({}, 401);
    const id = decodeURIComponent(h.path.split("/").at(-1) ?? "");

    if (h.host === "tickets.lidlplus.com") {
      if (h.path === "/api/v2/FI/tickets") {
        const page = Number(h.query.get("pageNumber"));
        const rows = this.visits.slice((page - 1) * this.size, page * this.size);
        return json({
          page,
          size: this.size,
          totalCount: this.visits.length,
          tickets: rows.map((v) => ({ id: v.id, isFavorite: false, date: v.date, totalAmount: (v.total ?? sumOf(v.list)) / 100, storeCode: v.store, currency: { code: "EUR", symbol: "€" }, articlesCount: v.list.length, couponsUsedCount: v.coupons ?? 0, isHtml: true })),
        });
      }
      const visit = this.visits.find((v) => v.id === id);
      return visit && h.path.startsWith("/api/v3/FI/tickets/") ? json(ticket(visit)) : json({}, 404);
    }
    if (h.host === "stores.lidlplus.com" && h.path === "/api/v1/users/me/favorite/FI") return this.home === null ? { status: 204 } : json(this.home);
    if (h.host === "offers.lidlplus.com" && h.path === "/app/api/v4/FI/FI0601/offers") return json({ offers: this.offers });
    if (h.host === "coupons.lidlplus.com") {
      const listed = this.coupons.map(({ isRedeemed: _, ...c }) => c);
      if (h.path === "/app/api/v4/promotionslist") return json({ sections: [{ name: "FavoriteStore", promotions: listed.slice(0, 1) }, { name: "AllStores", promotions: listed.slice(1) }] });
      if (h.path.startsWith("/app/api/v4/promotionsdetails/")) return json({ id, title: "Kahvit", isRedeemed: this.coupons.find((c) => c.id === id)?.isRedeemed ?? false, imageUrl: "https://example.invalid/x.png", conditions: { description: "<p>Enintään 2 kpl&nbsp;taloutta kohden.</p>", legalText: "Voimassa Lidl-myymälöissä." } });
      const coupon = this.coupons.find((c) => c.id === decodeURIComponent(h.path.split("/").at(-2) ?? ""));
      const [version, active] = h.method === "POST" ? ["v1", true] : ["v2", false];
      if (coupon && h.path === `/app/api/${version}/promotions/${coupon.id}/activation`) {
        coupon.isActivated = active as boolean;
        return { status: 204 };
      }
    }
    return json({}, 404);
  }
}
