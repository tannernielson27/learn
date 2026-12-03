import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PersonHistoryState } from "@/lib/owner/personActionState";
import { PersonHistory, historyTime } from "./PersonHistory";

const ENTRIES: PersonHistoryState = {
  status: "loaded",
  entries: [
    { at: "2026-12-03T18:05:00Z", text: "Role changed from Teacher to Admin by the owner." },
    { at: "2026-12-02T09:00:00Z", text: "Sign-in link email, delivered, sent by the owner." },
  ],
};

describe("historyTime", () => {
  it("shows a time in the zone it is given, naming the zone", () => {
    expect(historyTime("2026-12-03T18:05:00Z", "America/Denver")).toBe("Dec 3, 2026, 11:05 AM MST");
    expect(historyTime("2026-12-03T18:05:00Z", "UTC")).toBe("Dec 3, 2026, 6:05 PM UTC");
  });

  it("shows nothing for a time that is not one, and uses the viewer's zone by default", () => {
    expect(historyTime("not a time")).toBe("");
    expect(historyTime("2026-12-03T18:05:00Z")).toMatch(/^Dec \d, 2026/);
  });
});

describe("PersonHistory", () => {
  it("loads, then lists each entry newest first with its time", async () => {
    const load = vi.fn(async () => ENTRIES);
    render(<PersonHistory profileId="p1" name="Ada" load={load} timeZone="UTC" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading the history");
    const list = await screen.findByRole("list", { name: "History for Ada" });
    const items = list.querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Dec 3, 2026, 6:05 PM UTC");
    expect(items[0]).toHaveTextContent("Role changed from Teacher to Admin by the owner.");
    expect(items[0]!.querySelector("time")).toHaveAttribute("datetime", "2026-12-03T18:05:00Z");
    expect(load).toHaveBeenCalledWith("p1");
  });

  it("says when nothing has happened yet", async () => {
    render(
      <PersonHistory
        profileId="p1"
        name="Ada"
        load={async () => ({ status: "loaded", entries: [] })}
      />,
    );
    expect(
      await screen.findByText("Nothing has happened to Ada’s account yet."),
    ).toBeInTheDocument();
  });

  it("says so when it cannot load, and tries again", async () => {
    const load = vi
      .fn<(id: string) => Promise<PersonHistoryState>>()
      .mockResolvedValueOnce({
        status: "error",
        message: "The history could not be loaded. Try again.",
      })
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(ENTRIES);
    render(<PersonHistory profileId="p1" name="Ada" load={load} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(3);
  });
});
