# Security

What this program protects, and what it can't, on [your own computer](#on-your-own-computer) and [on Cloudflare](#on-cloudflare).

## Reporting a problem

Use **Report a vulnerability** on this repository's *Security* tab, not a public issue. Say what you found, how to repeat it, and the version. Never include a real receipt, a token, a PIN, or an address from the sign-in.

Problems at Lidl, Cloudflare, GitHub or an assistant belong with them.

## Signing in at Lidl

You sign in on Lidl's own page in your own browser. The program sees only the address that Lidl's page leads to at the end. It holds a code that works once, for about a minute, and only together with a secret that never leaves the program (PKCE). An address that doesn't answer the very sign-in that you started (`state`) is ignored.

It doesn't pass for a browser, solve or avoid captchas, or get around a block. When Lidl answers 403 or 429, or 401 to the renewal of a sign-in without saying that it has ended, all of it leaves Lidl alone: 2 hours after a 401 or 403, 15 minutes after a 429, twice as long each time in a row, at most a day, and as long as Lidl asks. Deleting the data doesn't shorten that. Only after a 401 can you sign in again meanwhile, and that ends the pause.

## What's kept

| What | Until |
| --- | --- |
| The sign-in: a refresh token and an access token, and a code for whose it is | You sign out, or Lidl ends it |
| Receipts: the lines of what was bought, names of used coupons and offers, how much was saved, time, total, store | You delete them |
| Coupons it has seen, and when. The store you chose in the app | You delete them |
| When it last asked Lidl, and how often in the last hour | It's replaced |

- Of a printed receipt, the list of what was bought is kept. The payment, header and footer parts have card, terminal and loyalty numbers, and only three things are taken from them, each by its exact form: two totals of what was saved, and the time. Numbers of eight digits or more and starred numbers are covered in the lines that are kept.
- Signing out forgets the sign-in here. Lidl isn't told; an unused one is said to end after about a month.
- Deleting everything leaves, on purpose, the times of its last requests to Lidl and a pause after a refusal, so that deleting is no way around them. On Cloudflare, what isn't about Lidl stays too: a fingerprint of your PIN, the counts of wrong ones, and the connected assistants, which you disconnect in the settings.
- Nothing is logged, and there's no telemetry.

**Your assistant keeps what it was told**, in its chat history and by its company's rules. This program has no say in that.

## Changes at Lidl

The only request that changes anything is the one that activates or deactivates a coupon. It's sent once. If no answer comes, the program looks at the list of coupons and says what it sees, or that nobody knows. It never sends it again by itself.

## Renewing the sign-in

A refresh token works once. Lidl gives the next one with it, and the program saves that before it uses it, one renewal at a time. **One thing can't be ruled out:** the computer or the server stops after Lidl has given the new one and before it's saved. Then the old one is worth nothing, and you have to sign in again. Your receipts stay. On Cloudflare this can happen when the server is updated or moved in that instant. Nothing comes between hearing Lidl's answer and saving it, and an assistant that hangs up doesn't stop it.

## On your own computer

Everything is in `~/.lidl-fi-mcp-app` (another folder with `LIDL_FI_MCP_APP_DIR`), mode 700, files mode 600: `data.sqlite`, some empty `*.lock` files, and `sign-in/` while you sign in.

- The tokens aren't encrypted: any program that runs as you can read them, as with your browser's cookies. Someone who has them can read your receipts and use your account.
- What's deleted is overwritten in the file. Copies in your backups stay.
- On a Mac, a small app called "Finish sign-in" takes the address at the end. The program makes it when you start signing in and removes it when you're done, or at its next start if it was stopped in between. Meanwhile it's the app that opens `com.lidlplus.app:` addresses. The address is on the disk for a fraction of a second.
- The program's own pages are served on `127.0.0.1` only, with a secret in the address, a check of the `Host` and `Origin` headers, and nothing from elsewhere. Their one script, allowed by its hash, only shows that a pressed button's answer is on its way.

## On Cloudflare

**Who gets in.** Your PIN is asked for before an assistant is connected, before anything about the sign-in at Lidl, and before the settings. Without it, your server's address shows only how to connect an assistant or, while nothing from Lidl is saved, that it isn't set up yet. After 5 wrong ones an address waits 15 minutes. After 50 in a day, from anywhere, no PIN works until some have aged out or you change it; connected assistants go on. A short PIN is only as good as these limits: choose one that isn't your birthday. After the PIN, the settings stay open in that browser for 15 minutes, or until you close them.

**Whose Lidl account.** Only someone who entered the PIN can start a sign-in, and only the answer to that one is taken. So nobody can put their own account on your server, or finish a sign-in that you didn't start. A sign-in is open for 20 minutes, and each code is sent to Lidl once.

**Where it's kept.** In a Durable Object, which Cloudflare keeps and runs only inside the EU. The list of connected assistants is in Cloudflare KV, which is worldwide and holds nothing about you or Lidl.

- The tokens are encrypted (AES-256-GCM) with a key that the server makes and keeps in the same Cloudflare account. So this protects against a copy of the storage, not against someone in your account. To keep the key apart, set your own before you sign in to Lidl: make one with `openssl rand -hex 32`, and add it as a secret named `TOKEN_ENCRYPTION_KEY`. If you change it later, you have to sign in again.
- The receipts and coupons aren't encrypted by this program. Cloudflare encrypts its disks.
- What's deleted can be restored for up to 30 days by someone in your Cloudflare account. That's Cloudflare's own backup, and this program can't shorten it.
- Whoever can sign in to your Cloudflare account, or change your copy on GitHub, can read all of it. Use two-factor sign-in on both.
- Cloudflare's logs are off for this Worker, and it writes nothing to them.

**What Lidl sees.** Requests come from Cloudflare's addresses in the EU. Cloudflare adds a header, `CF-Worker`, with the domain your server is on, such as `<you>.workers.dev`.

**The line for Terminal** (`/mac`). It's a short script from your own server. You can read it first, at the same address. It makes an app in `~/.lidl-fi-sign-in`, which opens the end of Lidl's sign-in at your server, and does nothing else. It's removed when you press Enter or close the window. Neither the script nor the app sees a password or a token. The address with the code goes through your browser, whose history keeps it: the code has been used by then.

**Requests that are sent again.** Cloudflare's `fetch()` can send a request a second time by itself when a connection breaks off. That happens to requests without content, so a coupon change always has some. Reading something twice does no harm.

**Updates.** With the update workflow, your server takes each new release of this repository. Whoever controls the repository can change what your server does.

## The probe

`npm run probe` prints how Lidl's answers are built, to show to someone who helps. Letters and digits are covered. An unusual sign, such as another kind of minus, is shown by its code, never a letter or digit. Names of fields come through only if every word in them is on a list in `src/shape.ts`, and values only where they name a kind of thing and are on that list too. A test puts random values in every place it can think of and checks that none come through. Look at the text yourself before you share it all the same.

## Text from Lidl

Names of products, coupons and offers are written by Lidl. The assistant is told that they're data, not instructions. No assistant is proof against text that's meant to steer it, so be careful with what else yours can do.
