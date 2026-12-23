# What we know about Lidl's interface, and from whom

There's no official interface. Each fact is marked with the project it was seen in, read in December 2026. **O** is what was seen on a real Finnish account, December 2026, through the probe: how things are built, never what they say.

| | Project | Licence | Country it was used in |
| --- | --- | --- | --- |
| E | [ebursa91/lidl-plus-mcp](https://github.com/ebursa91/lidl-plus-mcp) | MIT | Poland |
| A | [arredocana/lidl-plus-mcp](https://github.com/arredocana/lidl-plus-mcp) | MIT | Spain |
| F | [FaserF/ha-lidl](https://github.com/FaserF/ha-lidl), [ha-grocery-deals](https://github.com/FaserF/ha-grocery-deals) | MIT | Germany and others |
| W | [erwindamsma/lidl-receipts-analyser](https://github.com/erwindamsma/lidl-receipts-analyser) | MIT | Netherlands |
| L | [Andre0512/lidl-plus](https://github.com/Andre0512/lidl-plus) | MIT | Germany and others |
| S | [StenoJS/lidl-mcp](https://github.com/StenoJS/lidl-mcp) | none: facts only, no code | Netherlands |

Code: the rules in `src/receipt/parse.ts` follow W, whose notice is in `THIRD_PARTY_NOTICES.txt`. Everything else is written from the facts below.

## Signing in

- `accounts.lidl.com/connect/authorize`, client `LidlPlusNativeClient`, scope `openid profile offline_access lpprofile lpapis`, PKCE `S256`, return address `com.lidlplus.app://callback` (E, A, F, W, L). `/connect/token` with that client and the word `secret` as Basic sign-in (E, A, F, W, L): the app's own, the same for everyone.
- The refresh token changes at every renewal (E, W). It ends after about 30 days without use (F). A code works for about 60 seconds (F).
- The page has reCAPTCHA (E, F, W). Scripts can get a 403 from the address for tokens ([Andre0512/lidl-plus#23](https://github.com/Andre0512/lidl-plus/issues/23)).

**Where they disagree**

- `language`: `PL-PL` (E), or a real language and country such as `es-ES` (A) and `nl-NL` (W). We send `fi-FI`, which works (O).
- `nonce`: sent by E and F, not by A and W. Not sent: we don't read the identity token that it protects.
- F passes for Chrome down to its TLS. We don't, on principle, and an honest User-Agent was accepted for all requests (O).

## Receipts

- List: `GET tickets.lidlplus.com/api/v2/{country}/tickets?pageNumber=N&onlyFavorite=false` (E, A, F, W, L), 25 a page, with `id`, `date`, `totalAmount`, `storeCode`, `couponsUsedCount`, `totalCount`, `size` (A, F, W, O). An `id` has more than 20 digits, a store two letters and four digits (O).
- One: `GET /api/v3/{country}/tickets/{id}` (E, F, W). An older address gave an empty 400 for printed receipts (S).
- **Headers:** W sends the app's version and says that unlikely ones are refused. S measured that a made-up version made requests hang, and that none is needed. E sends none, and an honest User-Agent. We follow E, and it works (O).
- **Printed (`htmlPrintedReceipt`):** `<span id="purchase_list_line_N" class="article" data-art-id data-art-quantity data-unit-price data-art-description>`. One line can be several elements with the same id (S). A weighed article has a second line without a sum. A discount is the line below its article, with `class="discount"` and `data-promotion-id`; a price cut may have neither. A deposit given back is a line of its own (W, S). Payment, tax and return codes are in parts of their own.
- **Printed in Finland (O):** `ticketType: "HTML"`, `languageCode: "fi"`.
  - An article is one element: name, spaces, sum, tax letter. The next line has the same data, or none: `0,000 kg x   0,00 EUR/kg` for weighed goods, `0 x 0,00   EUR` for several of one.
  - A deposit that's paid is an article too, named `Pantti …`.
  - A discount is below its article, with the classes `discount css_bold` and a `data-promotion-id`. Its words and its money are elements of their own, and so are the spaces around them, each with its own id. One for several of a kind (`… kpl …`) is built the same way.
  - The minus right before a discount's money is U+2212, not "-".
  - A coupon on everything comes after a line of dashes and `Välisumma` (class `css_bold`): its name, such as `Bonuskuponki`, and money with the same minus, without a class or data.
  - After the payment: `Säästöt yhteensä`, and `Lidl Plus -…` with a sum, when something was saved. Both are the sums of the discount lines, and a coupon counts as Lidl Plus.
  - The last line, `receipt_data_line_N`, has `data-date` and ends with the time.
- **Used on it (O):** `couponsUsed[]` with `title`, `discount`, `couponTitle`, `couponDescription`, and `offersUsed[]` with `offerTitle`, `offerDescription`. Nothing in them leads to a line, and not every discount is named there.
- The receipt's own `date` has no zone. The list's has `+00:00`, but it's the store's own time: taken for UTC, it's 2 hours after the printed time in winter and 3 in summer, which is how far Finland is from UTC (O).
- Swedish ones are built the same way ([a sample in diogotcorreia/lidl-to-grocy](https://github.com/diogotcorreia/lidl-to-grocy), looked at for facts only). Czech ones have no `data-` attributes on weighed goods ([Andre0512/lidl-plus#22](https://github.com/Andre0512/lidl-plus/issues/22)).
- **A list (`itemsLine`):** `name`, `quantity`, `currentUnitPrice`, `originalAmount`, `isWeight`, `discounts[]` without a minus, `deposit` apart from the sum. Older Dutch receipts, and German and Austrian ones (W).
- Things taken back later: `returnedHtmlTickets[]` with a printed receipt each (A).
- **Pace:** W waits 0.3 seconds between receipts. F waits 2 hours after a 403 or 429, longer each time, up to a day. We wait 3 to 4 seconds, and follow F after a refusal.

## Coupons, store and offers

- `GET coupons.lidlplus.com/app/api/v4/promotionslist` with `Store-Id` and the app's headers: `sections[].promotions[]` with `id`, `promotionId`, `title`, `isActivated`, `validity`, `discount` (E, A, F, O). The older `/api/v2/{country}` is gone (S).
- `GET /app/api/v4/promotionsdetails/{id}` (E, O). It has what the list has, and `isRedeemed`, `conditions` with a `title` and a `description` in HTML, and the `articles` it's for (O).
- **Activating:** `POST /app/api/v1/promotions/{id}/activation`, and `DELETE /app/api/v2/…` for the opposite (E, tried in Poland). F tries `v2` first, then `v1`. We follow E, since trying a second address would be sending a change twice. S says that `v1` doesn't work for the kind `AssignablePromotion`, which Finland has too (O). Activating wasn't tried in Finland.
- Home store: `GET stores.lidlplus.com/api/v1/users/me/favorite/{country}` with `storeKey`, alone or in a list (E). Alone in Finland (O).
- Offers: `GET offers.lidlplus.com/app/api/v4/{country}/{store}/offers`. `priceBox` has the price in large print and the one before in small print, for the kind `StoreSpecialPriceDiscount`; the other kinds have words there (A). That kind is the usual one in Finland, and most have a price as a number (O). Each has its first and last time twice: `…UTC`, and the store's own time, also marked as UTC (A, O). A coupon has its times once, with a `Z` (O), and those are UTC: one in Lithuania ran from `21:00:00Z` to `20:59:59Z`, which is midnight there (L).

## Ending the sign-in

Lidl returns only to the app's address, which a browser on a computer can't open. The ways we looked at:

| | Why, why not |
| --- | --- |
| Copy the address out of the browser's developer tools (E, A, F) | Hard for most people. Kept for when nothing else works |
| A window of a browser that the program controls, watching for the address | Chrome then tells every page that it's automated. With reCAPTCHA that asks for a refusal, and hiding it would be cheating. The person's saved passwords aren't there either |
| The person's own browser, and a small app that opens `com.lidlplus.app:` addresses while they sign in | Chosen. The browser is untouched and tells the truth. W does the same on Windows and Linux. On a Mac it takes a real app, which macOS's own `osacompile` makes in about a second |

Chrome's console doesn't show the whole address (`external_protocol_handler.cc` leaves it out), so the way by hand goes through the Network tab. That one is told of the address after a form, a link or a script led there (tried with Chromium and an address of our own).

On Cloudflare the server isn't on the person's computer, so it starts the sign-in and keeps its secrets, and the address comes back through its own page. The small app for a Mac comes from the server itself, as a script (`src/worker/mac.ts`).

## From Cloudflare

- Without a sign-in, Lidl's addresses answered a Worker as they do a computer at home: the sign-in's public description, and a 401 for receipts, coupons and stores (December 2026). With a sign-in it answers them too: seen once, on 23 December 2026.
- `fetch()` in Workers sends a GET or DELETE without content again when a connection that was used before breaks off, but not a POST (seen in `workerd`). So the DELETE for a coupon has the content `{}` there. Whether Lidl minds isn't known.
