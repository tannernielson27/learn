import { describe, expect, it } from "vitest";
import { freeAccessEmail, renderFreeAccessEmail, type FreeAccessEmailContent } from "./freeAccess";

const LINK = "https://learn.example/author/workspace";

function render(content: Omit<FreeAccessEmailContent, "link">) {
  return renderFreeAccessEmail({ ...content, link: LINK });
}

describe("the free access emails", () => {
  it("says the workspace has free access and nothing to pay, as Billing does", () => {
    const email = render({
      event: "granted",
      access: "free_access",
      lastDay: null,
      teacherCap: null,
    });
    expect(email.subject).toBe("Your LeaRN workspace has free access");
    expect(email.text).toContain("There is nothing to pay.");
    expect(email.text).toContain(`Open your workspace: ${LINK}`);
    expect(email.text).not.toContain("through");
  });

  it("gives free access's last day when it has one", () => {
    const email = render({
      event: "granted",
      access: "free_access",
      lastDay: "31 March 2031",
      teacherCap: null,
    });
    expect(email.text).toContain("Your free access lasts through 31 March 2031.");
  });

  it("names a Program trial with its end and its teachers", () => {
    const email = render({
      event: "granted",
      access: "program_trial",
      lastDay: "2 January 2027",
      teacherCap: 40,
    });
    expect(email.subject).toBe("Your LeaRN Program trial has started");
    expect(email.text).toContain("It ends on 2 January 2027, with up to 40 teachers.");
  });

  it("names a Program with its last day and its teachers", () => {
    const email = render({
      event: "granted",
      access: "program",
      lastDay: "31 August 2031",
      teacherCap: 80,
    });
    expect(email.subject).toBe("Your LeaRN Program has started");
    expect(email.text).toContain("through 31 August 2031, for up to 80 teachers.");
  });

  it("says when a Program was extended", () => {
    const email = render({
      event: "extended",
      access: "program",
      lastDay: "31 August 2032",
      teacherCap: null,
    });
    expect(email.subject).toBe("Your LeaRN Program has been extended");
    expect(email.text).toContain("now runs through 31 August 2032.");
  });

  it("says free access or a Program has ended, and that nothing is lost", () => {
    const free = render({
      event: "revoked",
      access: "free_access",
      lastDay: null,
      teacherCap: null,
    });
    expect(free.subject).toBe("Your LeaRN workspace's free access has ended");
    expect(free.text).toContain("Everything in your workspace stays where it is.");
    const program = render({
      event: "revoked",
      access: "program",
      lastDay: null,
      teacherCap: null,
    });
    expect(program.subject).toBe("Your LeaRN Program has ended");
  });

  it("never names beta, grandfathered or exempt, never a price, never an emoji", () => {
    for (const event of ["granted", "extended", "revoked"] as const) {
      for (const access of ["free_access", "program_trial", "program"] as const) {
        const email = render({ event, access, lastDay: "1 May 2027", teacherCap: 15 });
        const all = `${email.subject}\n${email.text}\n${email.html}`;
        expect(all).not.toMatch(/beta|grandfather|exempt|comp\b|promo|\$|price|seat|tier/i);
        expect(all).not.toMatch(/\p{Extended_Pictographic}/u);
      }
    }
  });

  it("gives the preview the same layout, and refuses a link that is not http(s)", () => {
    const layout = freeAccessEmail({
      event: "granted",
      access: "program",
      lastDay: "31 August 2031",
      teacherCap: 80,
      link: LINK,
    });
    expect(layout.action).toEqual({ label: "Open your workspace", href: LINK });
    expect(() =>
      renderFreeAccessEmail({
        event: "granted",
        access: "free_access",
        lastDay: null,
        teacherCap: null,
        link: "javascript:alert(1)",
      }),
    ).toThrow();
  });
});
