/**
 * Whether the browser holds a Supabase session (2026-12 compute pass). `@supabase/ssr` keeps the
 * session in `sb-<project ref>-auth-token`, split into `.0`, `.1`… when it is long, and does not
 * set it httpOnly, so script on the page can see that it is there. Sign-out clears it.
 *
 * Only a hint for the prerendered landing and pricing pages: it decides whether to ask the server
 * who is looking, never what anyone may open. A stale or forged cookie costs one request that
 * answers with the visitor's entry. The PKCE code verifier (`…-auth-token-code-verifier`) is not a
 * session and does not count.
 */
const SESSION_COOKIE = /^sb-[^=]+-auth-token(?:\.\d+)?$/;

export function looksSignedIn(cookie: string): boolean {
  return cookie.split(";").some((pair) => {
    const at = pair.indexOf("=");
    if (at < 0) return false;
    return SESSION_COOKIE.test(pair.slice(0, at).trim()) && pair.slice(at + 1).trim() !== "";
  });
}
