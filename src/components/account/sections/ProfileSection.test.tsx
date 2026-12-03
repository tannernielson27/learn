import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE, type AccountProfile } from "@/lib/account/profileOptions";

vi.mock("@/app/account/actions", () => ({ saveDisplayName: vi.fn(), saveProfile: vi.fn() }));
const stored = vi.hoisted(() => ({ current: null as AccountProfile | null }));
const readAccountProfile = vi.hoisted(() => vi.fn(async () => stored.current));
vi.mock("@/lib/account/profileData", () => ({ readAccountProfile }));

const { ProfileSection } = await import("./ProfileSection");

const ME = "00000000-0000-4000-8000-0000000000a1";

function viewer(role: "instructor" | "admin" | "student" | null) {
  return {
    status: "signed_in" as const,
    supabase: {} as never,
    userId: ME,
    email: "ana@school.edu",
    role,
    displayName: "Ana Reyes",
  };
}

async function draw(role: "instructor" | "admin" | "student" | null, demo = false) {
  render(await ProfileSection({ viewer: viewer(role), demo }));
}

beforeEach(() => {
  vi.clearAllMocks();
  stored.current = { ...EMPTY_PROFILE, schoolName: "Westfield", timeZone: "Europe/London" };
});

describe("ProfileSection (#703)", () => {
  it("gives a teacher the name, then school, students, how many and time zone", async () => {
    await draw("instructor");
    expect(readAccountProfile).toHaveBeenCalledWith(expect.anything(), ME);
    expect(screen.getByRole("heading", { level: 3, name: "Name" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "School and time zone" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your name" })).toHaveValue("Ana Reyes");
    expect(screen.getByRole("textbox", { name: "School" })).toHaveValue("Westfield");
    expect(screen.getByRole("combobox", { name: "Time zone" })).toHaveValue("Europe/London");
    expect(screen.getByRole("button", { name: "Save profile" })).toBeInTheDocument();
  });

  it("gives a student, or an account with no role, the time zone only", async () => {
    await draw("student");
    expect(screen.getByRole("heading", { level: 3, name: "Time zone" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "School" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save time zone" })).toBeInTheDocument();
  });

  it("keeps the name form and says so when the profile cannot be read", async () => {
    stored.current = null;
    await draw("admin");
    expect(screen.getByRole("textbox", { name: "Your name" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Time zone" })).toBeNull();
    expect(screen.getByText(/cannot be changed just now/)).toBeInTheDocument();
  });

  it("offers the shared demo account no form, and reads nothing", async () => {
    await draw("instructor", true);
    expect(screen.getByText(/demo account is shared/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(readAccountProfile).not.toHaveBeenCalled();
  });
});
