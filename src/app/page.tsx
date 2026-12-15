import type { Metadata } from "next";
import { Landing } from "@/components/landing/Landing";

const TITLE = "LeaRN: live learning for the Next Generation NCLEX";
const DESCRIPTION =
  "Quizzes in every Next Generation NCLEX question format, with live sessions, assignments and " +
  "practice. For nursing teachers and their students.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "LeaRN",
    title: TITLE,
    description: DESCRIPTION,
  },
};

/**
 * Prerendered for a visitor (2026-12 compute pass): no session is read here, so `/` is a static
 * file and the proxy does not run on it. A signed-in visitor's first link is swapped in the
 * browser (`VisitorEntryProvider`).
 */
export default function HomePage() {
  return <Landing />;
}
