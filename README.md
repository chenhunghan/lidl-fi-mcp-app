# lidl-fi-mcp-app: an MCP server for Lidl Plus in Finland

Ask Claude, ChatGPT, Muse or another AI assistant about your own Lidl Plus receipts, coupons and offers in Finland, with a free MCP server that you run yourself. For example:

- What did I buy last week?
- How much do we spend at Lidl each month, and in which stores?
- Has coffee become more expensive?
- What do we buy most often?
- Which coupons have I had, and what did they save?
- Which coupons do I have now? Activate the cheese one.
- What's on offer in my store this week?
- Every Friday, tell me which coupons and offers fit what we usually buy.

> **Unofficial.** It isn't from Lidl, and Lidl hasn't approved it. Read the next part before you use it.

**Suomeksi:** Kysy tekoälyavustajaltasi, kuten ChatGPT:ltä tai Claudelta, omista Lidl Plus -kuiteistasi, kupongeistasi ja tarjouksista. Palvelin on maksuton, ja otat sen itse käyttöön omalla Cloudflare-tililläsi tai tietokoneellasi. Epävirallinen: se ei ole Lidlin tekemä eikä hyväksymä. Lidl Plussan ehdot kieltävät antamasta kolmansille osapuolille pääsyä tilillesi: [lue siitä ensin](#is-this-allowed) ja päätä itse. Ohjeet ovat englanniksi.

## Is this allowed?

Decide for yourself. [Lidl Plus's Finnish terms](https://www.lidl.fi/c/osallistumisehdot-lidl-plus/s10021544) (version 2.2, section 3) say:

> On kiellettyä antaa kolmansille osapuolille pääsy tilillesi.

In English: giving third parties access to your account is forbidden. The terms say nothing about programs like this one, and that isn't permission. A routine in your assistant is closer to automated use than a question is: whether to set one up is your decision too.

**What Lidl could do:** Lidl could end your membership, and your coupons and benefits with it. It could refuse this program's requests, or change something so that this stops working. It may not warn you.

**So run your own copy, for your own account.** There's no shared server, and nobody but you gets your sign-in. Don't run it for others. What you ask about does go to the company behind your assistant.

This is how it behaves:

- Every request names this program in its User-Agent. It signs in the way Lidl's app does, and for coupons and offers it also sends the app's name and version, as other people's projects do. It never passes for a browser.
- It has no schedule of its own. It asks Lidl when you sign in and when your assistant asks something, which can be a routine that you've set up. Once a day is enough for one.
- One request at a time, with pauses. Old receipts are read once, slowly.
- When Lidl says no, it stops for hours, and never looks for a way around.

## What may not work yet

This is new. With a real Finnish account, this was seen to work in December 2026:

- **On a computer:** signing in, and reading receipts, coupons and offers.
- **On Cloudflare:** signing in on a Mac with the line for Terminal, and asking from an assistant. That was once, on 23 December 2026. Lidl could still begin to refuse requests from Cloudflare.

Not tried yet: **activating a coupon**, in either way. What else nobody knows is in [docs/STATUS.md](docs/STATUS.md).

## Two ways to run it

Both do the same, and are free.

| | [On Cloudflare](#on-cloudflare) | [On your own computer](#on-your-own-computer) |
| --- | --- | --- |
| Works with | any assistant, also on your phone and the web | assistants on that computer |
| Works while | always | the computer is on |
| Your sign-in and receipts are kept | in your own Cloudflare account | on your computer only |
| You need | a Cloudflare and a GitHub account, and a computer once | [Node.js](https://nodejs.org) 22.19 or newer |

Each has a sign-in of its own at Lidl. Whether Lidl lets one account have both at once isn't known, so begin with one.

## On Cloudflare

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account. Cloudflare puts your own copy of this program on GitHub, and runs your server from it.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/lidl-fi-mcp-app)

1. Press **Deploy to Cloudflare**, log in, and connect GitHub when it asks. Tick **Create private Git repository**.
2. Enter **OWNER_PIN**: a new PIN that only you know, at least 4 characters. Not your Lidl password. Leave everything else as it is, and press **Deploy**.
3. **On a computer**, open your server's address: `https://lidl-fi-mcp-app.<you>.workers.dev`. Enter your PIN and follow the pages. You sign in on Lidl's own page. This is needed once.
4. From then on, the same address shows how to add your server to your assistant, on any device.
5. On the same page, open **Settings**, then **Updates**, and follow the steps.

**Why on a computer?** Lidl's sign-in ends at an address that only an app can open. On a phone that's Lidl's own app. On a Mac, the page gives you one line to paste in Terminal: it makes a small app that takes that address to your server, and removes it again. On Windows and Linux, the page shows how to copy the address by hand, in Chrome or Edge. You need nothing from this repository for either.

Never type your PIN or your Lidl password into a chat.

### Updates

Your copy looks for a new version every day, and Cloudflare then updates your server. Your PIN, sign-in, receipts and assistants stay. To update at once: your copy on GitHub, then *Actions* → **Update lidl-fi-mcp-app** → *Run workflow*.

Whoever controls this repository can then change the program that holds your sign-in. Turn updates on only if you trust that. Without them your server stays as it is, also when Lidl changes something and it stops working.

### Removing it

On your server's page: **Settings** → **Lidl Plus** → **Delete everything**. Then delete the Worker in Cloudflare, and your copy on GitHub.

## On your own computer

For assistants that run on that computer, such as Claude Code and Claude Desktop. It isn't on npm, so you build it yourself, with [Git](https://git-scm.com) and Node.js:

```sh
git clone https://github.com/chenhunghan/lidl-fi-mcp-app.git
cd lidl-fi-mcp-app
npm ci && npm run build:local
```

For Claude Code, then run this in the same folder:

```sh
claude mcp add --scope user lidl -- node "$PWD/dist/index.js"
```

For another assistant, add a local (stdio) MCP server there, with the command `node` and the full path of `dist/index.js`.

Then ask your assistant to sign in to Lidl. A page opens in your browser. Press **Sign in at Lidl**, and sign in on Lidl's own page. On a Mac your browser then asks whether to open **Finish sign-in**: allow it. On Windows and Linux the page shows how to copy one address by hand.

**To update,** run `git pull && npm ci && npm run build:local` in the folder, and restart your assistant.

**To delete it,** ask your assistant to sign out of Lidl, and say whether to delete the saved receipts too. Or run `node dist/index.js reset` in the folder. Then remove the server from your assistant, and delete the folder and `.lidl-fi-mcp-app` in your home folder.

## What it can do

It reads your receipts, coupons and offers. The first time, reading old receipts takes a while: about 3 minutes for 50. It goes on by itself, and continues from where it stopped.

It can change one thing: it activates or deactivates a coupon, one at a time, when you ask or have said which ones it always may. It can't order, scratch cards, or open boxes. Your assistant is told to change a coupon only with your wish, but may read without asking you first. Whether it keeps to that is up to the assistant.

## What's kept

- your sign-in (a token, never the password)
- what was on your receipts: products, prices, discounts, used coupons, store, time and total. Not your card, loyalty or terminal numbers
- the coupons it has seen, so you can ask about them later

It's kept only in the place in the table above. On Cloudflare the sign-in is encrypted, and stored and used inside the EU. Nothing is logged, and nothing is sent anywhere except to Lidl and to your assistant. Details: [SECURITY.md](SECURITY.md).

## When something is wrong

- **"Lidl refused"**: the program leaves Lidl alone for some hours. Nothing you do makes that shorter.
- **"Lidl has ended the sign-in"**: sign in again. Your assistant can start it. On Cloudflare it's also in **Settings** → **Lidl Plus**. Your saved receipts are still there.
- **A receipt "doesn't add up"**: something on it was misread. Trust the Lidl Plus app. On a computer, `npm run probe` in the program's folder shows how a receipt is built, without what it says.
- **You forgot your PIN**: in Cloudflare, open your Worker, then *Settings* → *Variables and Secrets*, and change `OWNER_PIN`.

Never put a receipt, a token or an address from the sign-in in a public issue.

## Questions and answers

### Is there an MCP server for Lidl Plus?

This is one, unofficial, for accounts in Finland. Read [what Lidl's terms say](#is-this-allowed) first, and [what may not work yet](#what-may-not-work-yet).

### How do I ask Claude or ChatGPT about my Lidl receipts?

When you've decided to use it, set this server up, add it to your assistant, and ask *"How much do we spend at Lidl each month?"*. Claude Desktop and Claude Code can use it [on your own computer](#on-your-own-computer). ChatGPT, Muse, and Claude on the web or your phone need it [on Cloudflare](#on-cloudflare).

## Development

```sh
npm ci
npx playwright install chromium
npm run check && npm test
npm run dev                    # the Worker on this computer; put OWNER_PIN in .dev.vars first
```

The tests never reach Lidl: [test/emulator](test/emulator) imitates it. [AGENTS.md](AGENTS.md) says how the program is built, and [docs/lidl.md](docs/lidl.md) what's known about Lidl's interface.

## Licence

MIT. It learned from other people's projects: [docs/lidl.md](docs/lidl.md) and [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Lidl and Lidl Plus are trademarks of their owner.
