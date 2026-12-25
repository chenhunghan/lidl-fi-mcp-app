# Changelog

## [0.3.3](https://github.com/chenhunghan/lidl-fi-mcp-app/compare/lidl-fi-mcp-app-v0.3.2...lidl-fi-mcp-app-v0.3.3) (2026-12-25)


### Bug Fixes

* a refusal counts as soon as it begins, also when the rest is lost ([#15](https://github.com/chenhunghan/lidl-fi-mcp-app/issues/15)) ([57b21cf](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/57b21cf68c9315e4c8bf555848d63faf45464a67))

## [0.3.2](https://github.com/chenhunghan/lidl-fi-mcp-app/compare/lidl-fi-mcp-app-v0.3.1...lidl-fi-mcp-app-v0.3.2) (2026-12-25)


### Bug Fixes

* an offer that isn't found doesn't mean that Lidl doesn't sell it ([#13](https://github.com/chenhunghan/lidl-fi-mcp-app/issues/13)) ([f9df779](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/f9df779b7d1de52e1446919618a0dffbef34829c))

## [0.3.1](https://github.com/chenhunghan/lidl-fi-mcp-app/compare/lidl-fi-mcp-app-v0.3.0...lidl-fi-mcp-app-v0.3.1) (2026-12-25)


### Bug Fixes

* don't say that a coupon is already not active when Lidl's list doesn't say it ([e03ae14](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/e03ae1492ed6ca4f113a89fd5f4e229a9814d00f))
* don't say that a coupon wasn't changed when Lidl's answer doesn't say so ([e03ae14](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/e03ae1492ed6ca4f113a89fd5f4e229a9814d00f))
* don't take an empty list of receipts for the whole list when it says it has some ([e03ae14](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/e03ae1492ed6ca4f113a89fd5f4e229a9814d00f))
* keep working when a page is closed while the server starts ([e03ae14](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/e03ae1492ed6ca4f113a89fd5f4e229a9814d00f))
* say when coupons weren't understood, instead of "no coupons" ([e03ae14](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/e03ae1492ed6ca4f113a89fd5f4e229a9814d00f))
* stay signed in when Lidl gives an odd answer while the sign-in is renewed ([e03ae14](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/e03ae1492ed6ca4f113a89fd5f4e229a9814d00f))

## [0.3.0](https://github.com/chenhunghan/lidl-fi-mcp-app/compare/lidl-fi-mcp-app-v0.2.0...lidl-fi-mcp-app-v0.3.0) (2026-12-25)


### Features

* assistants may use this in routines, and are told to be proactive ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))


### Bug Fixes

* close an open sign-in page when the person signs out or deletes everything ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* count twelve months, not eleven, on the last days of a month ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* delete also which store the person chose, when Lidl was just asked for it ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* don't say that receipts are still there when they were deleted from another page ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* don't say to ask again in a minute for a receipt that's next tried a day later ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* don't sign in after all when the person said no, signed out or deleted everything meanwhile ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* get receipts that were left out after reading Lidl's list broke off ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* include the newest receipts when reading a long list went on later ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* say how many entries of Lidl's list weren't understood, also of new ones ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* say that everything saved was deleted, also when nobody was signed in ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* say that new receipts may be missing when Lidl is slow to answer ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* say the total and what doesn't add up also when a long receipt gets cut ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* say what's missing also in an answer that's too long and gets cut ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* say when products, prices or savings lack receipts that weren't understood ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* say when the newest receipt may not be the newest ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))
* wait in the terminal for a sign-in page that an assistant has open ([53521e8](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/53521e85dc40cc075cbb31eb11b2680d1bb63421))

## [0.2.0](https://github.com/chenhunghan/lidl-fi-mcp-app/compare/lidl-fi-mcp-app-v0.1.1...lidl-fi-mcp-app-v0.2.0) (2026-12-23)


### Features

* show at once that a pressed button's answer is on its way ([#7](https://github.com/chenhunghan/lidl-fi-mcp-app/issues/7)) ([923100b](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/923100ba99dd03d9e2cadba0ad0f9a5eeb79a6c5))


### Bug Fixes

* let assistants use the newest protocol on Cloudflare too ([923100b](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/923100ba99dd03d9e2cadba0ad0f9a5eeb79a6c5))
* tell Muse that access is renewed at the token address too ([923100b](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/923100ba99dd03d9e2cadba0ad0f9a5eeb79a6c5))

## [0.1.1](https://github.com/chenhunghan/lidl-fi-mcp-app/compare/lidl-fi-mcp-app-v0.1.0...lidl-fi-mcp-app-v0.1.1) (2026-12-23)


### Bug Fixes

* lead from the server's plain address to whatever comes next ([#3](https://github.com/chenhunghan/lidl-fi-mcp-app/issues/3)) ([b5cda72](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/b5cda72498fc4da4d59e50ec7efe2ce92af20420))
* wait for a receipt that's already on its way, not ask Lidl twice ([b5cda72](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/b5cda72498fc4da4d59e50ec7efe2ce92af20420))


### Documentation

* make the project easier to find, and list releases in the MCP registry ([#4](https://github.com/chenhunghan/lidl-fi-mcp-app/issues/4)) ([69fc67e](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/69fc67ed612a110dd1722016d5dfe3ed7e86e54e))

## 0.1.0 (2026-12-23)


### Features

* ask your own assistant about your own Lidl Plus receipts, coupons and offers ([2f606db](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/2f606db7c6ee11b42805273284beaf370da90c16))


### Bug Fixes

* refuse an answer that's too long, not take its start for all of it ([#2](https://github.com/chenhunghan/lidl-fi-mcp-app/issues/2)) ([e54ed9f](https://github.com/chenhunghan/lidl-fi-mcp-app/commit/e54ed9f6a5cd02a3fe44a7e64185bac14dbc1227))
