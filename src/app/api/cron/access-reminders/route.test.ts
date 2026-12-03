import { describe, expect, it, vi } from "vitest";

const handleAccessReminderCron = vi.fn(async () => new Response(null, { status: 204 }));
vi.mock("@/lib/accessReminders/cronRoute", () => ({
  handleAccessReminderCron: (...args: unknown[]) => handleAccessReminderCron(...(args as [])),
}));
vi.mock("@/lib/accessReminders/cronDeps", () => ({ accessReminderCronDeps: () => "deps" }));

const route = await import("./route");

describe("/api/cron/access-reminders", () => {
  it("answers POST only, so no GET, prefetch or crawler can start a run", () => {
    expect(Object.keys(route).sort()).toEqual(["POST", "maxDuration"]);
  });

  it("hands the request to the handler with the real dependencies", async () => {
    const request = new Request("https://learn.example/api/cron/access-reminders", {
      method: "POST",
    });
    const response = await route.POST(request);
    expect(response.status).toBe(204);
    expect(handleAccessReminderCron).toHaveBeenCalledWith(request, "deps");
  });
});
