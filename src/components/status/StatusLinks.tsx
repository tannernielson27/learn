import { TextLink } from "@/components/ui/TextLink";
import { NO_EMPTY_PREFETCH } from "@/components/ui/linkPrefetch";

/**
 * Where to go from a page that could not help (#267): home, or sign in. Real links, so Tab
 * reaches them and they open in a new tab like any other; each a 44px standalone `TextLink`.
 */
export function StatusLinks() {
  return (
    <p className="flex flex-wrap gap-x-6">
      <TextLink prefetch={NO_EMPTY_PREFETCH} href="/">
        Go to the home page
      </TextLink>
      <TextLink prefetch={NO_EMPTY_PREFETCH} href="/sign-in">
        Sign in
      </TextLink>
    </p>
  );
}
