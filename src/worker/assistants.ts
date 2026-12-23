/**
 * Where chat apps send people back to, whole: a host alone would also cover
 * other addresses there that anyone can set up (a custom GPT's, for one).
 * Whoever owns the address gets the access, whatever the app calls itself.
 */
const KNOWN = new Map([
  ["https://claude.ai/api/mcp/auth_callback", "Claude"],
  ["https://claude.com/api/mcp/auth_callback", "Claude"],
  ["https://chatgpt.com/connector_platform_oauth_redirect", "ChatGPT"],
  ["https://agent.meta.ai/api/hatch/oauth/callback", "Muse"],
]);

export const assistantAt = (address: string): string | undefined => KNOWN.get(address);

/** An address that errors may go back to: one we know, or the person's own computer. Any other would make this server a way to other sites. */
export function trusted(address: string): boolean {
  const url = URL.parse(address);
  return KNOWN.has(address) || (url !== null && /^https?:$/.test(url.protocol) && /^(localhost|127(\.\d+){3}|\[::1\])$/.test(url.hostname));
}
