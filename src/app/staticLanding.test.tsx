// 2026-12 compute pass: the landing page and pricing are prerendered for a visitor. Reading the
// session at all (cookies(), headers(), the server client, readLandingEntry) would make them
// dynamic again: a function call and a proxy call on every view. Each of those fails here.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const reached = vi.hoisted(() => vi.fn());
const refuse = (name: string) => () => {
  reached(name);
  throw new Error(`${name} read at request time`);
};
vi.mock("next/headers", () => ({ cookies: refuse("cookies"), headers: refuse("headers") }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: refuse("createSupabaseServerClient"),
}));
vi.mock("@/lib/auth/visitor", () => ({
  readLandingEntry: refuse("readLandingEntry"),
  readVisitor: refuse("readVisitor"),
}));
// The join code form posts to a Server Action that redirects.
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import HomePage from "./page";
import PricingPage from "./(site)/pricing/page";

describe("the landing page and pricing read nothing at request time", () => {
  it("/ draws the visitor's free trial and Sign in, and reads no session", () => {
    render(<HomePage />);
    expect(reached).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Start your free trial" })).toHaveAttribute(
      "href",
      "/sign-up",
    );
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in",
    );
    expect(screen.getAllByRole("link", { name: "Sign in" })).toHaveLength(2);
  });

  it("/pricing draws the free trial with its terms, and reads no session", () => {
    render(<PricingPage />);
    expect(reached).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "Start your free trial" }),
    ).toHaveAccessibleDescription();
  });

  it("neither page is an async component waiting on a request", () => {
    expect(HomePage()).not.toBeInstanceOf(Promise);
    expect(PricingPage()).not.toBeInstanceOf(Promise);
  });
});
