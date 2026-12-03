import { createClient } from "@supabase/supabase-js";
import {
  EMAIL_CHANGE_FROM_KEY,
  type CancelEmailChangeDeps,
  type StartEmailChangeDeps,
} from "@/lib/auth/emailChange";
import { takeEmailChangeAttempt } from "@/lib/auth/emailChangeLimit";
import type { RequestHeaders } from "@/lib/auth/signInRateLimit";
import type { Database } from "./database.types";
import { readSupabasePublicEnv } from "./env";
import type { createSupabaseServerClient } from "./server";
import { createSupabaseServiceClient } from "./service";

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/**
 * Checks a password without touching the browser's session (#704): a client of its own with the
 * publishable key, keeping nothing (no cookies, no storage), signs in once and, if that worked,
 * signs that one throwaway session out again. The person's own session is never read or written.
 */
export async function checkCurrentPassword(credentials: {
  email: string;
  password: string;
}): Promise<{ error: unknown }> {
  const { url, publishableKey } = readSupabasePublicEnv();
  const client = createClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error } = await client.auth.signInWithPassword(credentials);
  if (error) return { error };
  // Ends only the session just made; a failure here leaves one unused session to expire.
  await client.auth.signOut({ scope: "local" }).catch(() => undefined);
  return { error: null };
}

/** Removes the remembered old address from the account's `app_metadata`. */
export function forgetOldAddress(userId: string): () => Promise<{ error: unknown }> {
  return () =>
    createSupabaseServiceClient().auth.admin.updateUserById(userId, {
      // Null removes the one key; Supabase Auth leaves the rest of app_metadata as it is.
      app_metadata: { [EMAIL_CHANGE_FROM_KEY]: null },
    });
}

/** `startEmailChange`'s calls, for the signed-in person `userId`. */
export function startEmailChangeDeps(
  requestHeaders: RequestHeaders,
  userId: string,
): StartEmailChangeDeps {
  return {
    requestHeaders,
    take: (email) => takeEmailChangeAttempt(requestHeaders, email),
    checkPassword: checkCurrentPassword,
    // Made inside the call, so a missing secret key is a logged failure, not a thrown one.
    generateLink: (params) => createSupabaseServiceClient().auth.admin.generateLink(params),
    remember: (oldEmail) =>
      createSupabaseServiceClient().auth.admin.updateUserById(userId, {
        app_metadata: { [EMAIL_CHANGE_FROM_KEY]: oldEmail },
      }),
  };
}

/** `cancelEmailChange`'s calls: the person's own client for the cancel, so RLS-free but `auth.uid()`. */
export function cancelEmailChangeDeps(
  supabase: ServerClient,
  userId: string,
): CancelEmailChangeDeps {
  return {
    cancel: async () => {
      const { error } = await supabase.rpc("cancel_my_email_change");
      return { error };
    },
    forget: forgetOldAddress(userId),
  };
}
