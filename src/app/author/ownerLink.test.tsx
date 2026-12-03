import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * #687: the author layout shows the way to /owner/people only to a platform owner, in the account
 * menu. The page checks for itself; this pins who sees the link.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/author",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("./actions", () => ({ signOut: vi.fn(async () => undefined) }));

const USER = "00000000-0000-4000-8000-0000000000a1";
let signedIn = true;

const builder: Record<string, unknown> = {};
for (const step of ["select", "eq", "limit"]) builder[step] = () => builder;
builder.maybeSingle = async () => ({
  data: { org_id: "o", role: "instructor", display_name: "Ada" },
  error: null,
});
const client = {
  auth: {
    getClaims: async () => ({ data: signedIn ? { claims: { sub: USER, email: "a@b.c" } } : null }),
  },
  from: () => builder,
  rpc: vi.fn(async () => ({ data: null, error: null })),
};
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => client }));

const isPlatformOwnerViewer = vi.fn<(id: string) => Promise<boolean>>();
vi.mock("@/lib/owner/gate", () => ({
  isPlatformOwnerViewer: (id: string) => isPlatformOwnerViewer(id),
}));

const { default: AuthorLayout } = await import("./layout");
type Layout = (props: { children: ReactElement; params: Promise<object> }) => Promise<ReactElement>;

async function draw() {
  return render(
    await (AuthorLayout as unknown as Layout)({
      children: <p>Page</p>,
      params: Promise.resolve({}),
    }),
  );
}

const peopleLink = () => screen.queryByRole("link", { name: "People", hidden: true });

beforeEach(() => {
  signedIn = true;
  isPlatformOwnerViewer.mockReset();
});
afterEach(cleanup);

describe("the People link in the author layout", () => {
  it("is in the account menu for a platform owner", async () => {
    isPlatformOwnerViewer.mockResolvedValue(true);
    await draw();
    expect(peopleLink()).toHaveAttribute("href", "/owner/people");
    expect(isPlatformOwnerViewer).toHaveBeenCalledWith(USER);
  });

  it("is not there for a teacher who is not one", async () => {
    isPlatformOwnerViewer.mockResolvedValue(false);
    await draw();
    expect(peopleLink()).toBeNull();
  });

  it("is not asked about for a visitor", async () => {
    signedIn = false;
    await draw();
    expect(peopleLink()).toBeNull();
    expect(isPlatformOwnerViewer).not.toHaveBeenCalled();
  });
});
