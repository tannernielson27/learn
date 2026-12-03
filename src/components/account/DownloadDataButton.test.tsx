import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_EXPORT_PATH, DownloadDataButton, filenameFrom } from "./DownloadDataButton";

const createObjectURL = vi.fn(() => "blob:learn-data");
const revokeObjectURL = vi.fn();
let clicked: HTMLAnchorElement[] = [];

beforeEach(() => {
  clicked = [];
  Object.assign(URL, { createObjectURL, revokeObjectURL });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
});

function respond(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function press() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Download your data" }));
  });
}

describe("DownloadDataButton", () => {
  it("downloads the file the route sends, under the route's own name", async () => {
    const fetchMock = respond(
      new Response('{"format":"learn.account.v1"}', {
        status: 200,
        headers: { "content-disposition": 'attachment; filename="learn-data-2026-12-03.json"' },
      }),
    );
    render(<DownloadDataButton />);
    await press();
    expect(fetchMock).toHaveBeenCalledWith(ACCOUNT_EXPORT_PATH, {
      cache: "no-store",
      credentials: "same-origin",
    });
    expect(clicked).toHaveLength(1);
    expect(clicked[0]?.download).toBe("learn-data-2026-12-03.json");
    expect(clicked[0]?.href).toBe("blob:learn-data");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:learn-data");
    expect(screen.getByRole("status")).toHaveTextContent("Your file is downloading.");
  });

  it("says why when the route refuses, in the route's own words", async () => {
    respond(
      Response.json({ error: "You downloaded your data in the last 10 minutes." }, { status: 429 }),
    );
    render(<DownloadDataButton />);
    await press();
    expect(clicked).toHaveLength(0);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "You downloaded your data in the last 10 minutes.",
    );
  });

  it("falls back to a plain line when the refusal carries no reason", async () => {
    respond(new Response("<html>", { status: 502 }));
    render(<DownloadDataButton />);
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your data could not be downloaded just now. Try again in a few minutes.",
    );
  });

  it("says so when the network drops", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    render(<DownloadDataButton />);
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent("Your data could not be downloaded");
  });

  it("is busy, not pressable twice, while the file is gathered", async () => {
    let finish: (response: Response) => void = () => {};
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    render(<DownloadDataButton />);
    await press();
    const button = screen.getByRole("button", { name: "Download your data" });
    expect(button).toHaveAttribute("aria-busy", "true");
    fireEvent.click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => finish(new Response("{}", { status: 200 })));
    expect(button).not.toHaveAttribute("aria-busy");
  });
});

describe("filenameFrom", () => {
  it("reads the name from the header, and falls back to a dated name", () => {
    expect(filenameFrom('attachment; filename="learn-data-2026-12-03.json"')).toBe(
      "learn-data-2026-12-03.json",
    );
    expect(filenameFrom(null)).toBe("learn-data.json");
    expect(filenameFrom('attachment; filename="../evil.sh"')).toBe("learn-data.json");
  });
});
