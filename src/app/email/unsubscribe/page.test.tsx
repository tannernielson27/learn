import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signUnsubscribeToken } from "@/lib/email/unsubscribe";

const confirm = vi.hoisted(() =>
  vi.fn<(token: string) => Promise<{ status: "done" }>>(async () => ({ status: "done" })),
);
vi.mock("./actions", () => ({ confirmUnsubscribe: confirm }));

import UnsubscribePage from "./page";

const SECRET = "e".repeat(64);
const USER = "00000000-0000-4000-8000-000000000707";
const token = () =>
  signUnsubscribeToken(
    { userId: USER, category: "assignment_reminders" },
    { secret: SECRET, now: new Date() },
  );

async function renderWith(t: string | string[] | undefined) {
  render(
    await UnsubscribePage({
      params: Promise.resolve({}),
      searchParams: Promise.resolve(t === undefined ? {} : { t }),
    } as PageProps<"/email/unsubscribe">),
  );
}

beforeEach(() => {
  confirm.mockClear();
  vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", SECRET);
});

describe("/email/unsubscribe (#707)", () => {
  it("asks first for a good link, and changes nothing by being opened", async () => {
    await renderWith(token());
    expect(
      screen.getByRole("heading", { level: 1, name: "Turn off assignment reminders?" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Turn off assignment reminders" })).toBeEnabled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([
    ["no token", undefined],
    ["a tampered token", "v1.abc.def"],
    ["two tokens", ["a", "b"]],
  ])("reads the same for %s", async (_name, t) => {
    await renderWith(t);
    expect(
      screen.getByRole("heading", { name: /This unsubscribe link does not work any more/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Turn off/ })).toBeNull();
  });

  it("fails closed with no secret on the deployment", async () => {
    vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", "");
    await renderWith(token());
    expect(screen.queryByRole("button", { name: /Turn off/ })).toBeNull();
  });
});
