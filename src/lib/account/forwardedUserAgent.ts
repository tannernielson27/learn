/**
 * Sign-in runs on the server (Server Functions and route handlers), so without this the auth
 * service would record the server's own user agent on every session and the Signed-in devices
 * list (#705) could not tell a phone from a laptop. The server clients pass the browser's header
 * on. It is the browser's own value going to our own auth service; nothing else is added.
 */

export const MAX_USER_AGENT_LENGTH = 512;

const CONTROL = /[\u0000-\u001f\u007f]/g;

export function forwardedUserAgent(value: string | null | undefined): Record<string, string> {
  const cleaned = (value ?? "").replace(CONTROL, "").trim().slice(0, MAX_USER_AGENT_LENGTH);
  return cleaned === "" ? {} : { "user-agent": cleaned };
}
