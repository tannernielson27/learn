import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DeviceActionState, DevicesView } from "@/lib/account/devices";
import { SignedInDevices } from "./SignedInDevices";

const CURRENT = "00000000-0000-4000-8000-0000000000a1";
const PHONE = "00000000-0000-4000-8000-0000000000a2";

const listed: DevicesView = {
  status: "listed",
  devices: [
    {
      id: CURRENT,
      label: "Safari on Mac",
      current: true,
      signedIn: "Signed in Dec 2, 2026",
      lastActive: "Active now",
    },
    {
      id: PHONE,
      label: "Safari on iPhone",
      current: false,
      signedIn: "Signed in Nov 20, 2026",
      lastActive: "Last active Nov 28, 2026",
    },
  ],
};

type Action = (state: DeviceActionState, data: FormData) => Promise<DeviceActionState>;

function setup(view: DevicesView, end?: Action, others?: Action) {
  const endDevice = vi.fn<Action>(end ?? (async () => ({ status: "ended" })));
  const endOthers = vi.fn<Action>(others ?? (async () => ({ status: "ended" })));
  render(<SignedInDevices view={view} endDevice={endDevice} endOthers={endOthers} />);
  return { endDevice, endOthers };
}

describe("SignedInDevices", () => {
  it("lists each device with its name and dates, and marks this one", () => {
    setup(listed);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText("Safari on Mac")).toBeInTheDocument();
    expect(within(items[0]).getByText("This device")).toBeInTheDocument();
    expect(within(items[0]).getByText(/Signed in Dec 2, 2026/)).toBeInTheDocument();
    expect(within(items[0]).queryByRole("button")).toBeNull();
    expect(within(items[1]).getByText("Safari on iPhone")).toBeInTheDocument();
    expect(within(items[1]).getByText(/Last active Nov 28, 2026/)).toBeInTheDocument();
    expect(within(items[1]).queryByText("This device")).toBeNull();
  });

  it("signs out one other device by its id, and says so", async () => {
    const { endDevice } = setup(listed);
    await userEvent.click(screen.getByRole("button", { name: "Sign out Safari on iPhone" }));
    expect(endDevice).toHaveBeenCalledTimes(1);
    const data = endDevice.mock.calls[0][1];
    expect(data.get("sessionId")).toBe(PHONE);
    expect(await screen.findByRole("status")).toHaveTextContent("That device is signed out.");
  });

  it("signs out every other device at once", async () => {
    const { endOthers } = setup(listed);
    await userEvent.click(screen.getByRole("button", { name: "Sign out everywhere else" }));
    expect(endOthers).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Your other devices are signed out.",
    );
  });

  it("shows why a sign-out was refused", async () => {
    setup(listed, async () => ({ status: "error", error: "That device could not be signed out." }));
    await userEvent.click(screen.getByRole("button", { name: "Sign out Safari on iPhone" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That device could not be signed out.",
    );
  });

  it("offers no buttons when this is the only device", () => {
    setup({ status: "listed", devices: [listed.devices[0]] });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("No other device is signed in.")).toBeInTheDocument();
  });

  it("shows the shared demo account one line, and no list or buttons", () => {
    setup({ status: "shared" });
    expect(
      screen.getByText("The demo account is shared, so its devices are not listed here."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says when the list could not be read", () => {
    setup({ status: "unavailable" });
    expect(screen.getByText(/could not be loaded just now/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("never shows an address or a place", () => {
    setup(listed);
    expect(document.body.textContent).not.toMatch(/\d+\.\d+\.\d+\.\d+|\bIP\b|[Ll]ocation|Mozilla/);
  });
});
