import { describe, expect, it } from "vitest";
import type { DigestContent } from "@/lib/ownerDigest/digest";
import {
  DIGEST_LIST_LIMIT,
  digestParagraphs,
  digestSubject,
  ownerDigestEmail,
  renderOwnerDigestEmail,
} from "./ownerDigest";

const LINK = "https://learn.example/owner/people";

const FULL: DigestContent = {
  signUps: ["Ada Lovelace", "<b>Mary</b> & Co"],
  bounces: [
    { label: "typo@school.edu", kind: "bounced" },
    { label: null, kind: "complained" },
  ],
  accessEnding: [
    { workspace: "Florence's workspace", kind: "exempt", endsAt: "2026-12-14T00:00:00Z" },
    { workspace: "Nursing 301", kind: "unknown_kind", endsAt: null },
  ],
  sends: 38,
};

describe("the owner digest email", () => {
  it("counts each section in the subject", () => {
    expect(digestSubject(FULL)).toBe("LeaRN today: 2 sign-ups, 2 bounces, 2 free accesses ending");
    expect(digestSubject({ ...FULL, signUps: ["Ada"], bounces: [], accessEnding: [] })).toBe(
      "LeaRN today: 1 sign-up",
    );
    expect(
      digestSubject({
        signUps: [],
        bounces: [{ label: "a@b.c", kind: "bounced" }],
        accessEnding: [{ workspace: "W", kind: "beta", endsAt: null }],
        sends: 1,
      }),
    ).toBe("LeaRN today: 1 bounce, 1 free access ending");
  });

  it("says each section in a sentence", () => {
    const [signUps, bounces, ending] = digestParagraphs(FULL);
    expect(signUps).toBe("2 new sign-ups: Ada Lovelace, <b>Mary</b> & Co.");
    expect(bounces).toBe(
      "2 emails bounced or marked as spam: typo@school.edu (bounced), an address no longer kept (marked as spam). Each address is on the do-not-send list now.",
    );
    expect(ending).toBe(
      "Free access ending in the next 14 days: Florence's workspace (free access, ends Dec 14, 2026), Nursing 301 (free access).",
    );
  });

  it("lists at most ten names a section, then says how many more", () => {
    const many = Array.from({ length: DIGEST_LIST_LIMIT + 3 }, (_, i) => `Person ${i + 1}`);
    const [line] = digestParagraphs({ ...FULL, signUps: many, bounces: [], accessEnding: [] });
    expect(line).toContain("Person 10 and 3 more.");
    expect(line).not.toContain("Person 11");
  });

  it("escapes names in the HTML, links only to the People page, and counts the sends", () => {
    const email = renderOwnerDigestEmail(FULL, LINK);
    expect(email.html).toContain("&lt;b&gt;Mary&lt;/b&gt; &amp; Co");
    expect(email.html).not.toContain("<b>Mary</b>");
    expect(email.text).toContain(`Open People: ${LINK}`);
    expect(email.text).toContain(
      "38 emails sent in the last day, of 100 a day on the Resend plan.",
    );
    expect(email.html).not.toContain("/auth/confirm");
    expect(email.text).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("says one email in the singular, and gives the preview the same layout", () => {
    expect(renderOwnerDigestEmail({ ...FULL, sends: 1 }, LINK).text).toContain(
      "1 email sent in the last day",
    );
    const layout = ownerDigestEmail(FULL, LINK);
    expect(layout.action?.href).toBe(LINK);
    expect(layout.paragraphs).toHaveLength(3);
  });

  it("skips a section that is empty", () => {
    expect(digestParagraphs({ ...FULL, bounces: [], accessEnding: [] })).toHaveLength(1);
  });

  it("refuses a link that is not http(s)", () => {
    expect(() => renderOwnerDigestEmail(FULL, "ftp://x")).toThrow();
  });
});
