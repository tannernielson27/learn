import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE, type AccountProfile } from "@/lib/account/profileOptions";
import { ProfileFields, type ProfileFieldsProps } from "./ProfileFields";

const ZONES = ["America/Chicago", "America/Denver", "Europe/London", "UTC"];

function browserZone(zone: string) {
  const real = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
    this: Intl.DateTimeFormat,
  ) {
    return { ...real.call(this), timeZone: zone };
  });
}

function setup(props: Partial<ProfileFieldsProps> = {}, profile: Partial<AccountProfile> = {}) {
  render(
    <form aria-label="Profile">
      <ProfileFields
        teacher
        profile={{ ...EMPTY_PROFILE, ...profile }}
        zones={ZONES}
        error={null}
        {...props}
      />
    </form>,
  );
  return userEvent.setup();
}

function posted(): FormData {
  return new FormData(screen.getByRole("form", { name: "Profile" }) as HTMLFormElement);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ProfileFields", () => {
  it("gives a teacher the school, students, how many and time zone, all optional", () => {
    setup();
    expect(screen.getByRole("textbox", { name: "School" })).not.toBeRequired();
    expect(screen.getByRole("combobox", { name: "Students you teach" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "How many students" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Time zone" })).not.toBeRequired();
    expect(
      screen
        .getAllByRole("option")
        .filter((option) => option.closest("select")?.name === "programType")
        .map((option) => option.textContent),
    ).toEqual(["Not given", "ADN", "BSN", "PN", "Other"]);
    expect(
      screen
        .getAllByRole("option")
        .filter((option) => option.closest("select")?.name === "studentCount")
        .map((option) => option.textContent),
    ).toEqual(["Not given", "Under 25", "25 to 100", "100 to 250", "Over 250"]);
  });

  it("gives anyone else the time zone only", () => {
    setup({ teacher: false });
    expect(screen.queryByRole("textbox", { name: "School" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Students you teach" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Time zone" })).toBeInTheDocument();
  });

  it("shows what is saved, and posts what is chosen", async () => {
    const user = setup(
      {},
      {
        schoolName: "Westfield",
        programType: "bsn",
        studentCount: "25_to_100",
        timeZone: "Europe/London",
      },
    );
    expect(screen.getByRole("textbox", { name: "School" })).toHaveValue("Westfield");
    expect(screen.getByRole("combobox", { name: "Time zone" })).toHaveValue("Europe/London");
    await user.selectOptions(screen.getByRole("combobox", { name: "Students you teach" }), "PN");
    await user.selectOptions(screen.getByRole("combobox", { name: "Time zone" }), "UTC");
    const data = posted();
    expect(data.get("schoolName")).toBe("Westfield");
    expect(data.get("programType")).toBe("pn");
    expect(data.get("studentCount")).toBe("25_to_100");
    expect(data.get("timeZone")).toBe("UTC");
  });

  it("fills in this device's zone when none is saved, and says so", () => {
    browserZone("America/Chicago");
    setup();
    expect(screen.getByRole("combobox", { name: "Time zone" })).toHaveValue("America/Chicago");
    expect(screen.getByText("Filled in from this device.")).toBeInTheDocument();
  });

  it("keeps a saved zone over this device's", () => {
    browserZone("America/Chicago");
    setup({}, { timeZone: "Europe/London" });
    expect(screen.getByRole("combobox", { name: "Time zone" })).toHaveValue("Europe/London");
    expect(screen.queryByText("Filled in from this device.")).toBeNull();
  });

  it("leaves the zone unset when this device's is not offered", () => {
    browserZone("Antarctica/Troll");
    setup();
    expect(screen.getByRole("combobox", { name: "Time zone" })).toHaveValue("");
  });

  it("can clear the zone again", async () => {
    browserZone("America/Chicago");
    const user = setup();
    await user.selectOptions(screen.getByRole("combobox", { name: "Time zone" }), "Not set");
    expect(posted().get("timeZone")).toBe("");
    expect(screen.queryByText("Filled in from this device.")).toBeNull();
  });

  it("ties an error to its field and focuses it", () => {
    setup({ error: { field: "schoolName", error: "Keep it short." } });
    const field = screen.getByRole("textbox", { name: "School" });
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(expect.stringContaining("Keep it short."));
    expect(field).toHaveFocus();
  });

  it("marks a select's error too", () => {
    setup({ error: { field: "timeZone", error: "Choose a time zone from the list." } });
    const select = screen.getByRole("combobox", { name: "Time zone" });
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveAccessibleDescription(
      expect.stringContaining("Choose a time zone from the list."),
    );
    expect(select).toHaveFocus();
  });
});
