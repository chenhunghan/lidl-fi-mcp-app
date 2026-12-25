# Instructions for agents

An MCP server for a person's own Lidl Plus account in Finland. It runs on the person's own computer, or in their own Cloudflare account, with the same tools and answers. Ask the maintainer before changing a rule.

## Never

- Contact Lidl: no sign-in, no call to its app interface (accounts, tickets, coupons, stores, offers), and never ask anyone for a password, code or token. Only a person does that, with their own account. Lidl's public web pages and public repositories are fine to read.
- Put a real receipt, name, number or token in code, tests, issues, commit messages or logs, or anything about what somebody's account showed besides how Lidl's answers are built. Everything in `test/emulator` is invented.
- Work around a captcha, bot protection or a block: no browser's User-Agent or TLS fingerprint, no hidden automation, no shorter pauses.
- Serve several people from one server, or let the version for a computer be reached from another one.
- Add changes beyond one coupon at a time: no "activate all", scratch cards, boxes or orders.
- Send a change again when its outcome isn't known.
- Copy code from github.com/StenoJS/lidl-mcp: it has no licence. Facts are fine.
- Claim that Lidl allows this, use Lidl's logo, or make a page look like Lidl's.
- Tell anyone to run `npx lidl-fi-mcp-app`: the name on npm isn't ours yet.

## How it's built

Both versions share everything that isn't about where they run:

- `src/lidl/client.ts`: the only code that asks Lidl for something. One request at a time, pauses, the hourly limit, and renewing the sign-in.
- `src/store.ts`: what's saved, in SQLite, behind the small interface in `src/database.ts`. Synchronous everywhere, so nothing comes between Lidl's answer and saving it. `src/place.ts` is what else differs: how a request is sent, and what keeps two from running at once.
- `src/sync.ts`: brings new receipts, one at a time. With `runs`, a little at a time, and then it asks to be woken up.
- `src/receipt`: `source.ts` picks what may be kept, `parse.ts` reads it at every question, `words.ts` has the few words that matter. A better parser needs no new download. When `source.ts` keeps something more, every receipt has to be fetched once more: add a step to `correct` in `store.ts`.
- `src/reports.ts`: the texts of the answers. `src/server.ts`: the tools.
- `src/probe.ts`, `src/shape.ts`: what a person can show us of the real answers.

On a computer:

- `src/index.ts`: the command. One process for each assistant, no server in the background. They share a folder.
- `src/files.ts`: that folder, and locks that end with their process (`lidl.lock` for asking Lidl, `download.lock` for the receipts).
- `src/signin`: the pages, and the helper app that ends the sign-in on a Mac.

On Cloudflare (`src/worker`):

- `index.ts`: OAuth, limits, and which page. It passes an assistant's request on to one Durable Object, `object.ts`, which does everything else. Alarms bring the old receipts.
- `vault.ts`: wrong PINs, limits, disconnected assistants. `keys.ts`: sealing and signing, synchronous too.
- `landing.ts`: `/`, the only address that people have to know. It leads to whatever comes next, and tells strangers nothing more than whether the server is set up.
- `way-in.ts`: the sign-in at Lidl. `lidl-pages.ts`: its pages. `mac.ts`: the script that `/mac` gives.
- `words.ts`: every text on the pages, in both languages.
- `wrangler.jsonc`: people's copies get resource ids written into it. Never rename a binding, the class or the objects "owner" and "keyring", and only add migrations.
- `docs/update-lidl-fi-mcp-app.yml` is the update workflow for people's copies, which don't get `.github/`. The one in `.github/workflows` is the same file. A copy's workflow can't update itself, so its logic is in `scripts/merge-wrangler.mjs`.
- No script named `build`: Cloudflare would run it before each deploy.

`docs/lidl.md` says who saw each fact. `docs/STATUS.md` says what's unknown: after a new run of the probe, correct the parser, `test/emulator`, and both of these. The probe's text stays out of the project, and so does what was on those receipts: show how something is printed with invented purchases.

## To be found

- `server.json` is the entry in the official MCP registry, which other lists copy. The job `registry` in the release workflow sends it at each release (GitHub's sign-in, no token). It leads only to the README: the program isn't on npm, and an address in it would look like a hosted server. Keep the pointer to Lidl's terms in its description.
- `glama.json` lets the owner claim the Glama listing. The README's first lines and questions use the words people search for. Claim nothing there that isn't true.

## Work

- `npm run check`, `npm test`, `npm run build:local`, `npm run build:check` (the Worker's bundle and its size). `npx playwright install chromium` once.
- `SIZES=1` prints the sizes of the answers and `PROBE=1` the probe's text, both with `npx vitest run --reporter=default`. `PAGES_OUT=file` saves the pages.
- Whatever a tool says must be the same in both versions: `test/worker/assistants.test.ts` asks both.
- Lines that don't add up to the total are said, never corrected. An answer that isn't understood is an error, never an empty list.
- Money in cents, amounts in thousandths, times in Finland.
- Answers are short: totals and top lines, a limit, and what was left out. `test/tools.test.ts` measures them with two years of receipts.
- Tests stay on this computer (`test/support/offline.mjs` for Node.js, `--host-resolver-rules` for the browser, whose routes don't stop redirects), and wait for a result, not for a time. They never claim `com.lidlplus.app`: the helpers' tests use schemes of their own.
- The server has no schedule and no keep-alive: in the background it only finishes what a question began. A call from an assistant, also from a routine, is the person's use. The texts for assistants tell them to be proactive. They may read without asking first, tell and suggest: a coupon is changed only with the person's wish, which can be a standing one.
- Each rule has a test that fails without it.
- Pages: one question, few words, Finnish and English, WCAG 2.2 AA.
- A pressed button says that its answer is on its way (`BUSY_SCRIPT` in `src/html.ts`, on every page with a form). One that waits for Lidl has words of its own: `takesLong`. Every form must work without the script.
- Exact versions in package.json, the newest MCP SDK.
- Comments only for a why that isn't obvious. Conventional commits: release-please makes the releases from them.
