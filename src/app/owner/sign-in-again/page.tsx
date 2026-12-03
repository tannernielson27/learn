import type { Metadata } from "next";
import { ReadingWidth } from "@/components/authoring/PageWidth";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { TextLink } from "@/components/ui/TextLink";
import { requireOwner } from "@/lib/owner/gate";
import { OWNER_PEOPLE_PATH } from "@/lib/owner/paths";
import { signInAgainAction } from "./actions";

export const metadata: Metadata = { title: "Sign in again" };

// Who is asking decides whether this page exists: never prerendered.
export const dynamic = "force-dynamic";

/**
 * Where an owner action sends a session that signed in more than 15 minutes ago (ADR 0021 §5).
 * One line saying why, and one button. Owners only, like every /owner page.
 */
export default async function SignInAgainPage() {
  await requireOwner();
  return (
    <ReadingWidth className="flex flex-col gap-6">
      <PageHeader
        label="Owner"
        title="Sign in again"
        lead="Changes on the People page need a sign-in from the last 15 minutes. Sign in again, then you are back on the People page."
      />
      <form action={signInAgainAction}>
        <Button type="submit" variant="primary">
          Sign in again
        </Button>
      </form>
      <TextLink href={OWNER_PEOPLE_PATH}>Back to People</TextLink>
    </ReadingWidth>
  );
}
