/** The owner's pages (ADR 0021). Only platform owners can open them; anyone else gets not found. */
export const OWNER_PEOPLE_PATH = "/owner/people";

/**
 * Where an owner action sends a session that signed in more than 15 minutes ago. The sign-in page
 * itself would send a signed-in visitor straight back, so this owner-only page says why, then
 * signs this browser out and goes to sign-in with `next` set to the People page.
 */
export const OWNER_SIGN_IN_AGAIN_PATH = "/owner/sign-in-again";

/** Sign-in, coming back to the People page. */
export const OWNER_SIGN_IN_PATH = `/sign-in?next=${encodeURIComponent(OWNER_PEOPLE_PATH)}`;
