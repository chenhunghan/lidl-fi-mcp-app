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

Allow the tools that only read. \`lidl_set_coupon\` changes one coupon: use it only when the user asked for that coupon.

If nobody is signed in to Lidl yet, \`lidl_sign_in\` gives an address that the user has to open on a computer.

Use these tools only when the user has just asked something, never in a routine or a daily summary: Lidl hasn't approved this server, so it asks for little.

## Check

Run \`lidl_receipts\` and tell the user in a sentence what you found.
`;
