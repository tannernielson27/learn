import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEAVE_CLASS_DEMO,
  LEAVE_CLASS_WARNING,
  YOUR_CLASSES_UNAVAILABLE,
} from "@/lib/classes/yourClasses";
import type { SignedInViewer } from "@/lib/classes/viewer";

const classes = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/classInvites", () => ({ myClasses: async () => classes.current }));

const leave = vi.hoisted(() =>
  vi.fn<(classId: string) => Promise<{ ok: true }>>(async () => ({ ok: true })),
);
vi.mock("@/app/account/actions", () => ({ leaveClassAction: leave }));

import { YourClassesSection } from "./YourClassesSection";

const NUR_201 = "00000000-0000-4000-8000-0000000000c1";
const NUR_310 = "00000000-0000-4000-8000-0000000000c2";

const viewer = {
  status: "signed_in",
  supabase: {},
  userId: "00000000-0000-4000-8000-0000000000a1",
  email: "ana@school.edu",
  role: "student",
  displayName: "Ana",
} as unknown as SignedInViewer;

function twoClasses() {
  classes.current = [
    {
      id: NUR_201,
      name: "NUR 201",
      joinedAt: "2026-09-23T10:00:00Z",
      timeZone: "America/Denver",
      workspaceName: "Riverside Nursing",
      workspaceNumber: 1,
    },
    {
      id: NUR_310,
      name: "NUR 310",
      joinedAt: "2026-10-01T10:00:00Z",
      timeZone: "America/Denver",
      workspaceName: "Hillcrest College",
      workspaceNumber: 2,
    },
  ];
}

async function draw(demo = false) {
  return render(<>{await YourClassesSection({ viewer, demo })}</>);
}

beforeEach(() => {
  vi.clearAllMocks();
  twoClasses();
});

describe("YourClassesSection (#709)", () => {
  it("lists each class with its workspace and the day it was joined", async () => {
    await draw();
    const list = screen.getByRole("list", { name: "Your classes" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("NUR 201");
    expect(rows[0]).toHaveTextContent("Riverside Nursing");
    expect(rows[0]).toHaveTextContent("Joined Sep 23, 2026");
    expect(rows[1]).toHaveTextContent("NUR 310");
    expect(rows[1]).toHaveTextContent("Hillcrest College");
    expect(screen.getByText("You are in 2 classes.")).toBeInTheDocument();
  });

  it("asks before leaving and says what happens", async () => {
    const user = userEvent.setup();
    await draw();
    await user.click(screen.getByRole("button", { name: "Leave class NUR 310" }));
    expect(screen.getByText(LEAVE_CLASS_WARNING)).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Leave class" }));
    expect(leave.mock.calls[0]?.[0]).toBe(NUR_310);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("puts focus on the count line once a class is left, since its row goes", async () => {
    const user = userEvent.setup();
    await draw();
    await user.click(screen.getByRole("button", { name: "Leave class NUR 201" }));
    await user.click(screen.getByRole("button", { name: "Leave class" }));
    expect(screen.getByText("You are in 2 classes.")).toHaveFocus();
  });

  it("gives the demo account one line instead of the buttons", async () => {
    await draw(true);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getAllByText(LEAVE_CLASS_DEMO)).toHaveLength(1);
    expect(screen.getByText("NUR 201")).toBeInTheDocument();
  });

  it("sends a student with no class to the class code", async () => {
    classes.current = [];
    await draw();
    expect(screen.getByText("You are not in a class yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Join a class" })).toHaveAttribute("href", "/learn");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("says so when the classes cannot be read", async () => {
    classes.current = null;
    await draw();
    expect(screen.getByText(YOUR_CLASSES_UNAVAILABLE)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
