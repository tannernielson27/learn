import { googleSignInEnabled } from "@/lib/auth/googleSignIn";
import type { SignUpRole } from "@/lib/auth/signUp";
import { GoogleButton } from "./GoogleButton";

export interface GoogleSignInProps {
  /** `continueWithGoogle`. It redirects to Google, or back to sign-in with a reason. */
  action: (formData: FormData) => Promise<void>;
  /** Where to go afterwards; checked again on the server. */
  next: string;
  /** Sign-up's role, when the page knows it. */
  role?: SignUpRole | null;
  /** A class code carried through sign-up. */
  code?: string | null;
  /**
   * Above the page's own form (sign-in, sign-up), or below it where the form carries the page's
   * heading (a class invite, a workspace invitation). "or" always sits between the two.
   */
  placement?: "above" | "below";
}

/**
 * Continue with Google (#710), above a page's own form with "or" between them. Drawn only while
 * `NEXT_PUBLIC_GOOGLE_SIGN_IN` is "1", so it can ship before the provider is on. A Server
 * Component: the flag is read where it is set, and nothing about it reaches the browser when off.
 */
export function GoogleSignIn({
  action,
  next,
  role = null,
  code = null,
  placement = "above",
}: GoogleSignInProps) {
  if (!googleSignInEnabled()) return null;
  const form = (
    <form action={action}>
      <input type="hidden" name="next" value={next} />
      {role ? <input type="hidden" name="role" value={role} /> : null}
      {code ? <input type="hidden" name="code" value={code} /> : null}
      <GoogleButton />
    </form>
  );
  const or = (
    <div className="flex items-center gap-3 text-sm text-ink-2">
      <span className="h-px flex-1 bg-line" />
      <span>or</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
  return placement === "above" ? (
    <div className="mb-6 flex flex-col gap-6">
      {form}
      {or}
    </div>
  ) : (
    <div className="mt-6 flex flex-col gap-6">
      {or}
      {form}
    </div>
  );
}
