import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignedOutOnly, VisitorEntryProvider, useVisitorEntry } from "./VisitorEntry";

function Entry() {
  const entry = useVisitorEntry();
  return (
    <p>
      <a href={entry.href}>{entry.label}</a>
      <SignedOutOnly>
        <a href="/sign-in">Sign in</a>
      </SignedOutOnly>
    </p>
  );
}

const SESSION = "sb-vauokqoyvewtzubqajgh-auth-token";

function setCookie(value: string) {
  document.cookie = value;
}

describe("VisitorEntryProvider (2026-12 compute pass)", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setCookie(`${SESSION}=; max-age=0; path=/`);
  });

  it("makes no request for a visitor, and keeps the free trial and Sign in", async () => {
    render(
      <VisitorEntryProvider>
        <Entry />
      </VisitorEntryProvider>,
    );
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Start your free trial" })).toHaveAttribute(
      "href",
      "/sign-up",
    );
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });

  it("shows the visitor's link first, then a signed-in teacher's quizzes, in one request", async () => {
    setCookie(`${SESSION}=base64-abc; path=/`);
    let answer!: (response: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));

    render(
      <VisitorEntryProvider>
        <Entry />
      </VisitorEntryProvider>,
    );
    expect(screen.getByRole("link", { name: "Start your free trial" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();

    await act(async () => {
      answer(Response.json({ href: "/author", label: "Go to your quizzes" }));
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/landing-entry");
    expect(screen.getByRole("link", { name: "Go to your quizzes" })).toHaveAttribute(
      "href",
      "/author",
    );
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Start your free trial" })).toBeNull();
  });

  it("keeps the visitor's entry when the answer is a failure or not an entry", async () => {
    setCookie(`${SESSION}=base64-abc; path=/`);
    for (const respond of [
      async () => new Response("nope", { status: 500 }),
      async () => Response.json({ href: "https://evil.example", label: "Go" }),
      async () => {
        throw new TypeError("offline");
      },
    ]) {
      fetchMock.mockImplementationOnce(respond);
      const { unmount } = render(
        <VisitorEntryProvider>
          <Entry />
        </VisitorEntryProvider>,
      );
      await act(async () => {});
      expect(screen.getByRole("link", { name: "Start your free trial" })).toBeInTheDocument();
      unmount();
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("gives every reader outside a provider the visitor's entry", () => {
    render(<Entry />);
    expect(screen.getByRole("link", { name: "Start your free trial" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });
});
