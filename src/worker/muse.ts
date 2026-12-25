/** How Muse, which people set up by message, connects this server. */
export const musePrompt = (origin: string): string => `Connect my own Lidl Plus server. It's at ${origin}. Follow ${origin}/muse.md for the setup.`;

export const museGuide = (origin: string): string => `# Connect this server in Muse

This file is for Muse. The user gave you only their server's address. Read this and do the rest.

## Connect it

Use the custom-connector setup. Save it as \`custom.lidl\`. Copy each address exactly:

- MCP endpoint and resource: \`${origin}/mcp\` (Streamable HTTP)
- \`authorization_url\`: \`${origin}/authorize\`
- \`registration_url\`: \`${origin}/register\`, never \`/token\`
- Token: \`${origin}/token\`, for exchanging the code after sign-in and for refreshing access later, never for registering
- \`redirect_uri\`: Muse's own callback
- \`issuer_domain\`, \`domains\` and API host: \`${new URL(origin).host}\`
- Auth: OAuth 2.0 authorization code + PKCE, dynamic client registration
- Token endpoint auth method: \`none\` (no client secret)
- Scopes: none

Then give the user the sign-in link. They enter the PIN of their server on its own page. Never ask for it in the chat.

## Use it

Allow the tools that only read. \`lidl_set_coupon\` changes one coupon: suggest the ones that fit, but change one only with the user's wish. A standing wish, such as "always activate coffee coupons", counts as a yes.

If nobody is signed in to Lidl yet, \`lidl_sign_in\` gives an address that the user has to open on a computer.

## Be proactive

Use the tools that only read on your own initiative, without asking first. Tell the user what matters without waiting to be asked, and offer a routine. For example:

- each week before the shopping: coupons and offers that fit what they usually buy (\`lidl_products\`), and which end soon
- a price that went up (\`lidl_price_history\`)
- this month's spending against the last (\`lidl_spending\`)

Once a day is enough: offers change once or twice a week.

When an answer says that Lidl refused, or that they have to sign in, tell them once, and pause the routine until that's over.

## Check

Run \`lidl_receipts\` and tell the user in a sentence what you found. Then offer one routine, such as the look before the weekly shopping.
`;
