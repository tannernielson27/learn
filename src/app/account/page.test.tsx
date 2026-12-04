import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() =>
  vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ redirect }));

vi.mock("./actions", () => ({
  saveDisplayName: vi.fn(async () => ({ status: "idle" })),
  saveProfile: vi.fn(async () => ({ status: "idle" })),
}));

// #703: the Profile section's fields, read from the viewer's own row.
const profile = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
const readProfile = vi.hoisted(() => vi.fn(async () => profile.current));
vi.mock("@/lib/account/profileData", () => ({ readAccountProfile: readProfile }));

vi.mock("./emailPreferencesActions", () => ({
  saveEmailPreferencesAction: vi.fn(async () => ({ status: "idle" })),
}));

// #707: the person's email switches, as their own client reads them.
const preferences = vi.hoisted(() => ({
  current: { assignment_reminders: true } as Record<string, boolean> | Error,
}));
vi.mock("@/lib/supabase/emailPreferences", () => ({
  readEmailPreferences: async () => {
    if (preferences.current instanceof Error) throw preferences.current;
    return preferences.current;
  },
}));

const viewer = vi.hoisted(() => ({ current: { status: "signed_out" } as Record<string, unknown> }));
vi.mock("@/lib/classes/viewer", () => ({ readViewer: async () => viewer.current }));

const demo = vi.hoisted(() => ({ current: null as { email: string; password: string } | null }));
vi.mock("@/lib/auth/demoAccount", () => ({ readDemoAccount: () => demo.current }));

// `workspace_access()`'s answer: whether this teacher started the workspace and manages billing.
const access = vi.hoisted(() => ({ current: null as { canManage: boolean } | null }));
const readAccess = vi.hoisted(() => vi.fn(async () => access.current));
vi.mock("@/lib/billing/requestAccess", () => ({ readWorkspaceAccessOnce: readAccess }));

import AccountPage from "./page";
import { ACCOUNT_SECTIONS } from "./sections";

function signedIn(role: string | null, email = "nurse@school.edu") {
  viewer.current = {
    status: "signed_in",
    userId: "00000000-0000-4000-8000-0000000000a1",
    email,
    role,
    displayName: "Ana Reyes",
    supabase: {},
  };
}

async function renderPage() {
  render(await AccountPage());
}

function sectionNames(): string[] {
  return within(screen.getByRole("main"))
    .getAllByRole("heading", { level: 2 })
    .map((heading) => heading.textContent ?? "");
}

beforeEach(() => {
  vi.clearAllMocks();
  viewer.current = { status: "signed_out" };
  demo.current = null;
  access.current = null;
  preferences.current = { assignment_reminders: true };
  profile.current = {
    schoolName: "Westfield College of Nursing",
    programType: "bsn",
    studentCount: "25_to_100",
    timeZone: "America/Denver",
    promptedAt: null,
  };
});

describe("account page", () => {
  it("sends a visitor to sign in, and back here", async () => {
    await expect(AccountPage()).rejects.toThrow("redirect:/sign-in?next=%2Faccount");
  });

  it("gives a teacher Profile, Sign-in and security, Email, Your data and Workspace, in that order", async () => {
    signedIn("instructor");
    access.current = { canManage: false };
    await renderPage();

    expect(screen.getByRole("heading", { level: 1, name: "Your account" })).toBeInTheDocument();
    expect(sectionNames()).toEqual([
      "Profile",
      "Sign-in and security",
      "Email",
      "Email preferences",
      "Your data",
      "Workspace",
    ]);
    expect(screen.getByRole("textbox", { name: "Your name" })).toHaveValue("Ana Reyes");
    expect(screen.getByRole("link", { name: "Change your password" })).toHaveAttribute(
      "href",
      "/account/password?next=%2Faccount",
    );
    expect(screen.getByRole("region", { name: "Email" })).toHaveTextContent(
      "You sign in with nurse@school.edu.",
    );
    expect(screen.getByRole("link", { name: "Teachers and invitations" })).toHaveAttribute(
      "href",
      "/author/workspace",
    );
    expect(screen.getByRole("link", { name: "Go to your quizzes" })).toHaveAttribute(
      "href",
      "/author",
    );
    expect(screen.getByRole("navigation", { name: "Legal" })).toBeInTheDocument();
  });

  it("gives the teacher who started the workspace a Billing link to the workspace page", async () => {
    signedIn("instructor");
    access.current = { canManage: true };
    await renderPage();

    const workspace = screen.getByRole("region", { name: "Workspace" });
    expect(within(workspace).getByRole("link", { name: "Billing" })).toHaveAttribute(
      "href",
      "/author/workspace#billing-heading",
    );
    // Billing itself stays on the workspace page.
    expect(screen.queryByRole("button", { name: /billing|subscribe|plan/i })).toBeNull();
  });

  it("gives a teacher who did not start the workspace no Billing link", async () => {
    signedIn("admin");
    access.current = { canManage: false };
    await renderPage();

    expect(screen.getByRole("link", { name: "Teachers and invitations" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Billing" })).not.toBeInTheDocument();
  });

  it("gives no Billing link when the workspace's billing cannot be read", async () => {
    signedIn("instructor");
    await renderPage();

    expect(screen.queryByRole("link", { name: "Billing" })).not.toBeInTheDocument();
  });

  it("gives a student no Workspace section, and never asks about billing", async () => {
    signedIn("student");
    await renderPage();

    expect(sectionNames()).toEqual([
      "Profile",
      "Sign-in and security",
      "Email",
      "Email preferences",
      "Your data",
    ]);
    expect(screen.queryByRole("link", { name: "Teachers and invitations" })).toBeNull();
    expect(readAccess).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Go to your classes" })).toBeInTheDocument();
  });

  it("gives an account with no role yet only the sections for everyone", async () => {
    signedIn(null);
    await renderPage();

    expect(sectionNames()).toEqual([
      "Profile",
      "Sign-in and security",
      "Email",
      "Email preferences",
      "Your data",
    ]);
  });

  it("offers the shared demo account no name or password change", async () => {
    demo.current = { email: "demo@learn.test", password: "learn-demo-local" };
    signedIn("instructor", "Demo@learn.test");
    await renderPage();

    expect(sectionNames()).toEqual([
      "Profile",
      "Sign-in and security",
      "Email",
      "Email preferences",
      "Your data",
      "Workspace",
    ]);
    expect(screen.queryByRole("textbox", { name: "Your name" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Change your password" })).toBeNull();
    expect(screen.getByRole("region", { name: "Profile" })).toHaveTextContent(
      "its name and profile cannot be changed",
    );
    expect(screen.getByRole("region", { name: "Sign-in and security" })).toHaveTextContent(
      "its password cannot be changed",
    );
    const data = screen.getByRole("region", { name: "Your data" });
    expect(data).toHaveTextContent("it has no data of its own to download");
    expect(within(data).queryByRole("button")).toBeNull();
  });

  it("offers everyone a download of their data under Your data (#706)", async () => {
    for (const role of ["instructor", "student", null]) {
      signedIn(role);
      const { unmount } = render(await AccountPage());
      const data = screen.getByRole("region", { name: "Your data" });
      expect(
        within(data).getByRole("heading", { level: 3, name: "Download your data" }),
      ).toBeInTheDocument();
      expect(within(data).getByRole("button", { name: "Download your data" })).toBeInTheDocument();
      unmount();
    }
  });

  it("gives everyone a switch per optional email, and says which emails always send (#707)", async () => {
    signedIn("student");
    preferences.current = { assignment_reminders: false };
    await renderPage();

    const section = screen.getByRole("region", { name: "Email preferences" });
    const box = within(section).getByRole("checkbox", { name: "Assignment reminders" });
    expect(box).not.toBeChecked();
    expect(box).toBeEnabled();
    expect(section).toHaveTextContent("Payment, security and sign-in emails always send.");
    expect(within(section).getByRole("button", { name: "Save email settings" })).toBeEnabled();
  });

  it("shows the demo account its email switches, read-only (#707)", async () => {
    demo.current = { email: "demo@learn.test", password: "learn-demo-local" };
    signedIn("instructor", "demo@learn.test");
    await renderPage();

    const section = screen.getByRole("region", { name: "Email preferences" });
    const box = within(section).getByRole("checkbox", { name: "Assignment reminders" });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(within(section).queryByRole("button")).toBeNull();
    expect(section).toHaveTextContent("its email settings cannot be changed");
  });

  it("says so when the email switches do not load (#707)", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    signedIn("student");
    preferences.current = new Error("email_preferences read: 08006");
    await renderPage();

    expect(screen.getByRole("region", { name: "Email preferences" })).toHaveTextContent(
      "Your email settings did not load.",
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    logged.mockRestore();
  });

  it("puts a teacher's school, students, how many and time zone in Profile (#703)", async () => {
    signedIn("instructor");
    await renderPage();

    const section = screen.getByRole("region", { name: "Profile" });
    expect(
      within(section).getByRole("heading", { level: 3, name: "School and time zone" }),
    ).toBeInTheDocument();
    expect(within(section).getByRole("textbox", { name: "School" })).toHaveValue(
      "Westfield College of Nursing",
    );
    expect(within(section).getByRole("combobox", { name: "Students you teach" })).toHaveValue(
      "bsn",
    );
    expect(within(section).getByRole("combobox", { name: "How many students" })).toHaveValue(
      "25_to_100",
    );
    expect(within(section).getByRole("combobox", { name: "Time zone" })).toHaveValue(
      "America/Denver",
    );
  });

  it("gives a student the time zone in Profile, and no school fields (#703)", async () => {
    signedIn("student");
    await renderPage();

    const section = screen.getByRole("region", { name: "Profile" });
    expect(within(section).getByRole("combobox", { name: "Time zone" })).toBeInTheDocument();
    expect(within(section).queryByRole("textbox", { name: "School" })).toBeNull();
    expect(within(section).getByRole("button", { name: "Save time zone" })).toBeInTheDocument();
  });

  it("builds the side navigation from the same list as the sections, in order", async () => {
    signedIn("instructor");
    await renderPage();

    const nav = screen.getByRole("navigation", { name: "Settings" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual(
      ACCOUNT_SECTIONS.map((entry) => [entry.title, `#${entry.id}`]),
    );
    for (const entry of ACCOUNT_SECTIONS) {
      const region = screen.getByRole("region", { name: entry.title });
      expect(region).toHaveAttribute("id", entry.id);
    }
  });

  it("has one h1, and no emoji anywhere in the page", async () => {
    signedIn("instructor");
    access.current = { canManage: true };
    const { container } = render(await AccountPage());

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(container.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
