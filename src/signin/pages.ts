/** The sign-in pages, in Finnish and English. Those on Cloudflare share the way by hand and the last pages (worker/lidl-pages.ts). */
import { ask, field, type Language, page, takesLong } from "../html.js";

export const TERMS_URL = "https://www.lidl.fi/c/osallistumisehdot-lidl-plus/s10021544";

export const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

export const WORDS = {
  en: {
    title: "Let your assistant use Lidl Plus?",
    what: "What you ask about is sent to the company behind your assistant.",
    end: "At the end, let your browser open <b>Finish sign-in</b>.",
    yes: "Sign in at Lidl",
    no: "Don't sign in",
    nextQuestion: "What happens next?",
    next: "You sign in on Lidl's own page, in your own browser. This program can't see your password. Then it reads your receipts, coupons and offers. It changes a coupon only when you ask.",
    byHand: "Nothing happened after signing in? Finish by hand.",
    allowedQuestion: "Is this allowed?",
    allowed: `Lidl's terms forbid giving others access to your account. This program runs only on your computer, but Lidl hasn't approved it, and could end your membership. It isn't from Lidl. ${link(TERMS_URL, "Read the terms")} and decide for yourself.`,
    stopped: "OK, you weren't signed in",
    close: "You can close this tab.",
    old: "This page has closed",
    oldMore: "Ask your assistant to sign in to Lidl again, and a new one opens.",
    done: "Done. Go back to your assistant.",
    doneMore: "Try asking what you bought last week. You can close this tab, and Lidl's.",
    handTitle: "Finish by hand",
    steps: [
      "In Chrome or Edge, open LINK and press <b>F12</b> (<b>⌥⌘I</b> on a Mac).",
      "Choose <b>Network</b>, then tick <b>Preserve log</b>.",
      "Sign in there.",
      "Right-click the line that starts with <b>callback</b>. Choose <b>Copy</b>, then <b>Copy URL</b>.",
      "Paste it here within a minute.",
    ],
    page: "Lidl's sign-in page",
    address: "The address you copied",
    finish: "Finish",
    signingIn: "Signing in…",
    stillSigningIn: "Still signing in. It's taking longer than usual.",
    notThat: "That isn't it. The right one starts with com.lidlplus.app.",
    older: "That's from an earlier try. Sign in again.",
    failed: "Lidl didn't accept the sign-in",
    failedMore: "It may have taken too long.",
    again: "Try again",
    refused: "Lidl said no for now",
    refusedMore: "You weren't signed in. Try again tomorrow. Asking again before that doesn't help.",
  },
  fi: {
    title: "Saako avustajasi käyttää Lidl Plussaa?",
    what: "Se, mitä kysyt, lähetetään avustajasi takana olevalle yritykselle.",
    end: "Anna selaimen lopuksi avata <b>Finish sign-in</b>.",
    yes: "Kirjaudu Lidliin",
    no: "En kirjaudu",
    nextQuestion: "Mitä sitten tapahtuu?",
    next: "Kirjaudut Lidlin omalla sivulla, omassa selaimessasi. Tämä ohjelma ei näe salasanaasi. Sen jälkeen se lukee kuittisi, kuponkisi ja tarjoukset. Kuponkia se muuttaa vain, kun pyydät.",
    byHand: "Eikö kirjautumisen jälkeen tapahtunut mitään? Viimeistele käsin.",
    allowedQuestion: "Onko tämä sallittua?",
    allowed: `Lidlin ehdot kieltävät antamasta muille pääsyä tiliisi. Tämä ohjelma toimii vain omalla tietokoneellasi, mutta Lidl ei ole hyväksynyt sitä ja voisi päättää jäsenyytesi. Ohjelma ei ole Lidlin. ${link(TERMS_URL, "Lue ehdot")} ja päätä itse.`,
    stopped: "Selvä, sinua ei kirjattu sisään",
    close: "Voit sulkea tämän välilehden.",
    old: "Tämä sivu on sulkeutunut",
    oldMore: "Pyydä avustajaasi kirjautumaan Lidliin uudelleen, niin uusi sivu avautuu.",
    done: "Valmis. Palaa avustajasi luo.",
    doneMore: "Kysy vaikka, mitä ostit viime viikolla. Voit sulkea tämän ja Lidlin välilehden.",
    handTitle: "Viimeistele käsin",
    steps: [
      "Avaa Chromessa tai Edgessä LINK ja paina <b>F12</b> (Macissa <b>⌥⌘I</b>).",
      "Valitse <b>Verkko</b> ja sitten <b>Säilytä loki</b>.",
      "Kirjaudu siellä.",
      "Napsauta oikealla painikkeella riviä, jonka alussa lukee <b>callback</b>. Valitse <b>Kopioi</b> ja sitten <b>Kopioi URL-osoite</b>.",
      "Liitä se tähän minuutin kuluessa.",
    ],
    page: "Lidlin kirjautumissivu",
    address: "Kopioimasi osoite",
    finish: "Valmis",
    signingIn: "Kirjaudutaan…",
    stillSigningIn: "Kirjaudutaan vielä. Tämä kestää tavallista pidempään.",
    notThat: "Tämä ei ole se. Oikean alussa lukee com.lidlplus.app.",
    older: "Tämä on aiemmasta yrityksestä. Kirjaudu uudelleen.",
    failed: "Lidl ei hyväksynyt kirjautumista",
    failedMore: "Siihen saattoi kulua liikaa aikaa.",
    again: "Yritä uudelleen",
    refused: "Lidl kieltäytyi toistaiseksi",
    refusedMore: "Sinua ei kirjattu sisään. Yritä huomenna uudelleen. Sitä ennen siitä ei ole apua.",
  },
} satisfies Record<Language, Record<string, string | string[]>>;

/** Addresses of the pages, each with the secret that this sign-in has. */
export interface Links {
  start: string;
  /** Leads to Lidl's own page */
  lidl: string;
  byHand: string;
}

/** `ends`: whether the helper app is there, so that the sign-in ends by itself. */
export function startPage(language: Language, links: Links, ends: boolean): Response {
  const w = WORDS[language];
  const go = ends ? `<a class="go" href="${links.lidl}" target="_blank" rel="noopener noreferrer">${w.yes}</a>` : `<a class="go" href="${links.byHand}">${w.yes}</a>`;
  const more = `${w.next}${ends ? ` <a href="${links.byHand}">${w.byHand}</a>` : ""}`;
  return page({
    language,
    title: w.title,
    body: `<p>${w.what}</p>${ends ? `<p>${w.end}</p>` : ""}<div class="end">${go}<form method="post" action="${links.start}"><button class="quiet" name="choice" value="no">${w.no}</button></form>${ask(w.nextQuestion, more)}${ask(w.allowedQuestion, w.allowed)}</div>`,
  });
}

export function byHandPage(language: Language, links: Links, wrong?: "notThat" | "older"): Response {
  const w = WORDS[language];
  const steps = w.steps.map((s) => `<li>${s.replace("LINK", `<a href="${links.lidl}" target="_blank" rel="noopener noreferrer">${w.page}</a>`)}</li>`).join("");
  return page({
    language,
    title: w.handTitle,
    ...(wrong && { error: w[wrong], status: 400 }),
    body: `<ol>${steps}</ol><form method="post" action="${links.byHand}">${field("address", w.address, wrong !== undefined)}<div class="end"><button class="go"${takesLong(w.signingIn, w.stillSigningIn)}>${w.finish}</button></div></form>`,
  });
}

export function donePage(language: Language): Response {
  const w = WORDS[language];
  return page({ language, title: w.done, body: `<p>${w.doneMore}</p>` });
}

export function failedPage(language: Language, links: Links): Response {
  const w = WORDS[language];
  return page({ language, title: w.failed, status: 400, body: `<p>${w.failedMore}</p><div class="end"><a class="go" href="${links.start}">${w.again}</a></div>` });
}

export function refusedPage(language: Language): Response {
  const w = WORDS[language];
  return page({ language, title: w.refused, status: 503, body: `<p>${w.refusedMore}</p>` });
}

export function stoppedPage(language: Language): Response {
  const w = WORDS[language];
  return page({ language, title: w.stopped, body: `<p>${w.close}</p>` });
}

export function oldPage(language: Language): Response {
  const w = WORDS[language];
  return page({ language, title: w.old, status: 404, body: `<p>${w.oldMore}</p>` });
}
