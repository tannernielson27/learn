import { describe, expect, it } from "vitest";
import type { HistoryRow } from "@/lib/supabase/ownerActions";
import { describeHistory } from "./history";

function audit(
  action: string,
  actorKind = "owner",
  detail: Record<string, unknown> = {},
): HistoryRow {
  return { source: "audit", at: "2026-12-03T10:00:00Z", action, status: null, actorKind, detail };
}

describe("describeHistory", () => {
  it("says each email with its status and who sent it", () => {
    expect(
      describeHistory([
        {
          source: "email",
          at: "t",
          action: "sign_in",
          status: "delivered",
          actorKind: "owner",
          detail: {},
        },
        {
          source: "email",
          at: "t",
          action: "reminder",
          status: "bounced",
          actorKind: "system",
          detail: {},
        },
        {
          source: "email",
          at: "t",
          action: "new_kind",
          status: "odd",
          actorKind: "teacher",
          detail: {},
        },
        {
          source: "email",
          at: "t",
          action: "welcome",
          status: null,
          actorKind: "system",
          detail: {},
        },
      ]).map((entry) => entry.text),
    ).toEqual([
      "Sign-in link email, delivered, sent by the owner.",
      "Assignment reminder email, bounced.",
      "Email, odd, sent by a teacher.",
      "Welcome email.",
    ]);
  });

  it("says each audit event as a sentence, keeping the time", () => {
    const rows = [
      audit("owner_add_person", "owner", { destination: "shared_workspace_teacher" }),
      audit("owner_add_person", "owner", { destination: "own_workspace_free" }),
      audit("owner_set_role", "owner", { from_role: "instructor", to_role: "admin" }),
      audit("role_changed", "system", { from_role: "admin", to_role: "nonsense" }),
      audit("owner_remove_from_shared_workspace"),
      audit("workspace_member_removed", "teacher"),
      audit("workspace_moved", "system"),
      audit("workspace_invite_accepted", "teacher"),
      audit("owner_clear_suppression"),
      audit("owner_send_sign_in_link"),
      audit("owner_send_password_reset"),
      audit("owner_resend_invite"),
      audit("something_else", "robot"),
    ];
    const entries = describeHistory(rows);
    expect(entries[0]).toEqual({
      at: "2026-12-03T10:00:00Z",
      text: "Added by the owner as a teacher in the shared LeaRN workspace.",
    });
    expect(entries.map((entry) => entry.text).slice(1)).toEqual([
      "Added by the owner as a teacher with their own workspace and free access.",
      "Role changed from Teacher to Admin by the owner.",
      "Role changed from Admin to no role by the system.",
      "Removed from the shared workspace by the owner, into an empty workspace of their own, and signed out everywhere.",
      "Removed from their workspace by a teacher, into an empty workspace of their own.",
      "Moved to another workspace by the system.",
      "Accepted an invitation to a workspace.",
      "Taken off the do-not-send list by the owner.",
      "The owner sent a sign-in link.",
      "The owner sent a password reset.",
      "The owner sent the invitation again.",
      "Something else by the system.",
    ]);
  });

  it("never quotes an address from a detail", () => {
    const [entry] = describeHistory([
      audit("owner_clear_suppression", "owner", { email: "x@y.z" }),
    ]);
    expect(entry!.text).not.toContain("@");
  });
});
