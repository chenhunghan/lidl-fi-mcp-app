/** Reading the OAuth library's tokens, to refuse assistants that were disconnected. */

/** The grant's id in one of its tokens, `user:grant:secret`. */
export function grantOf(token: string | null | undefined): string | undefined {
  const parts = (token ?? "").split(":");
  return parts.length === 3 && parts[1] ? parts[1] : undefined;
}

/** The refresh token of a request for new tokens. The request's body stays readable. */
export async function refreshTokenOf(request: Request): Promise<string | null> {
  // As the library reads it: the type before any parameters, in any case
  const type = (request.headers.get("Content-Type") ?? "").split(";", 1).join().trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") return null;
  const form = new URLSearchParams(await request.clone().text());
  return form.get("grant_type") === "refresh_token" ? form.get("refresh_token") : null;
}
