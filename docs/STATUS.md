# Status

December 2026. How Lidl's answers are built was seen on a real Finnish account, through the probe, with every letter and digit covered. The imitation in `test/emulator` is built after that. Details are in [lidl.md](lidl.md), marked O.

## What was seen in Finland, with the program on a computer

- Signing in works, and Lidl answers for `FI`, with our own User-Agent and `fi-FI`.
- Receipts, one receipt, home store, coupons, one coupon and offers are all understood.
- Receipts are printed lines (`ticketType: "HTML"`), in Finnish. The ones that were looked at add up to their totals, and to what they say was saved.
- The times in Lidl's list are the store's own, though marked as UTC.
- Receipts name the coupons and offers used, but not which line is theirs.

## What was seen in Finland, with the program on Cloudflare

Once, on 23 December 2026: signing in on a Mac with the line for Terminal and the small app that it makes, and asking from an assistant. So Lidl let a server at Cloudflare's addresses in the EU sign in and read.

## What works against the imitation, in both versions

- Signing in by the helper app on a Mac, and by hand
- Renewing the sign-in, also with two assistants at once, and when the program is stopped in between
- Receipts, spending, products, prices, coupons, coupon history, offers, and changing one coupon: the same answers from both
- Stopping when Lidl refuses

Both helper apps were also tried on a Mac with an address scheme of our own: made, opened, removed.

## What nobody knows yet

The program doesn't guess: where it matters, an answer that isn't understood is said.

| Unknown | What the program does until then |
| --- | --- |
| Whether Lidl goes on accepting requests from Cloudflare's addresses in the EU | If it's refused, it stops and says so |
| Whether a second sign-in ends the first, for example one on Cloudflare and one on a computer | Each says when its own has ended |
| Whether Lidl accepts content (`{}`) with the DELETE for a coupon, which only the version on Cloudflare sends | If it's refused, it says that the coupon wasn't changed |
| How long a code from the sign-in lasts. One project says about a minute | Says "within a minute" on the page by hand |
| Whether the helper app or the way by hand works with Lidl's real page on Windows and Linux | Nobody tried either |
| Whether a discount for several of a kind counts as Lidl Plus. The probe doesn't show which | Goes by the receipt's own total for Lidl Plus |
| Whether `v1` activates Finnish coupons, and all kinds of them (`Standard` and `AssignablePromotion` exist) | Sends it once, then checks the list and says what it shows |
| Whether the monthly bonus, which only Finland has, is ever printed in another way than as a coupon after "Välisumma" | Reads a coupon there as a discount on the whole receipt, whatever its name |
| How returned bottles are printed, on a receipt and since April 2026 on one of their own | Knows them by their words, which are guesses. If the lines don't add up, says so, and by how much |
| How a returned product is printed, and whether a return is also a receipt of its own in the list | Shows a linked return with the receipt, and doesn't take it off the sums |
| How rounding is printed when paying in cash | If the lines don't add up to the total, says so, and by how much |
| Whether the list says `isActivated` also for a coupon that isn't active | Lists one without it as not active. Asked to deactivate it, says that the list doesn't say, and changes nothing |
| Whether `isRedeemed` is true for every used coupon. Only a coupon's own answer has it, not the list | Believes a yes, and remembers it. Says nothing about a no |
| How far back Lidl keeps receipts | Reads the list to its end |
| What happens on a Mac that has Lidl's own app installed | macOS chooses one of the two. If it's Lidl's, finish by hand |

## Cloudflare's free plan

Measured in December 2026 with Cloudflare's own simulator on a computer, not on Cloudflare:

| | Measured | Free plan |
| --- | --- | --- |
| Processor time for a page or an assistant's question, Worker and Durable Object together | 1 to 5 ms | 10 ms for the Worker, 30 s for the object |
| Reading a receipt from Lidl's answer | 1 to 4 ms | the same 30 s |
| Requests to Lidl in one run | about 23, and 43 at most by the program's own limits | 50 |
| Rows read for each receipt or question, with 300 receipts saved | under 1,000 | 5 million a day |
| The Worker's size | 2.0 MB, 0.4 MB compressed | 64 MB |
| Starting it | 0.07 s | 1 s |

## The probe

For someone with an account of their own, in a terminal, in this folder:

```sh
npm ci
npm run probe
```

It opens the sign-in page if needed, then asks Lidl for about eight things, slowly, and changes nothing. It shows up to three receipts, first those already saved that don't add up. Every letter and digit is covered. It's worth running when an answer says that a receipt doesn't add up, after returning bottles or a product, and after the first monthly bonus. With it, correct in this order: `src/receipt/words.ts`, `src/receipt/parse.ts`, `src/receipt/source.ts`, then `test/emulator` and these documents.

## Not built

- The sign-in ending by itself on Windows and Linux. erwindamsma/lidl-receipts-analyser does it there by registering the address scheme; we can't try it here
- A package on npm. Until the name there is ours, don't tell anyone to run `npx lidl-fi-mcp-app`
