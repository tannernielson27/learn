import { beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLISH_ALL, PUBLISH_DRAFTS_ERRORS } from "@/lib/authoring/bulkPublish";
import { RATE_LIMIT_ERRORS } from "@/lib/authoring/rateLimit";

/**
 * The quiz page's Publish all drafts and Publish selected, with the writer check, the limit and
 * the writes faked: what the action reads from the form, what it asks, and what it tells the page.
 */

const BANK = "6e4d4a8f-2b3c-4d5e-9f60-1b2c3d4e5f01";
const ORG = "5d3c3a7e-1a2b-4c3d-8e5f-0a1b2c3d4e01";
const ITEM = "7f5e5b90-3c4d-4e6f-8a71-2c3d4e5f6a01";

const supabase = { tag: "client" };
const requireWriter = vi.fn(async (next: string) => ({ supabase, orgId: ORG, next }));
vi.mock("@/lib/authoring/writer", () => ({
  requireWriter: (next: string) => requireWriter(next),
}));

const checkRateLimit = vi.fn(
  async () => ({ ok: true }) as { ok: true } | { ok: false; error: string },
);
vi.mock("@/lib/authoring/rateLimit", async (original) => ({
  ...(await original<typeof import("@/lib/authoring/rateLimit")>()),
  checkRateLimit: () => checkRateLimit(),
}));

const publishDrafts = vi.fn();
vi.mock("@/lib/authoring/bulkPublishData", () => ({
  publishDrafts: (...args: unknown[]) => publishDrafts(...args),
}));

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

const { publishDraftsAction } = await import("./publishDraftsActions");

function form(entries: [string, string][]): FormData {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

const IDLE = { status: "idle" } as const;

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue({ ok: true });
});

describe("publishDraftsAction", () => {
  it("publishes the checked questions and says how many, and what stayed", async () => {
    publishDrafts.mockResolvedValue({
      published: 2,
      refusals: ["1 question has no rationale yet. Write one, then publish."],
      more: false,
      failed: false,
    });
    const state = await publishDraftsAction(BANK, IDLE, form([["item", ITEM]]));
    expect(publishDrafts).toHaveBeenCalledWith(supabase, {
      bankId: BANK,
      orgId: ORG,
      itemIds: [ITEM],
    });
    expect(requireWriter).toHaveBeenCalledWith(`/author/banks/${BANK}`);
    expect(state).toEqual({
      status: "done",
      message: "Published 2 questions.",
      refusals: ["1 question has no rationale yet. Write one, then publish."],
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/author/banks/${BANK}`);
  });

  it("asks for every draft on Publish all drafts", async () => {
    publishDrafts.mockResolvedValue({ published: 1, refusals: [], more: false, failed: false });
    await publishDraftsAction(BANK, IDLE, form([[PUBLISH_ALL, "1"]]));
    expect(publishDrafts).toHaveBeenCalledWith(supabase, {
      bankId: BANK,
      orgId: ORG,
      itemIds: null,
    });
  });

  it("refuses a bad quiz or selection before signing in", async () => {
    expect(await publishDraftsAction("nope", IDLE, form([["item", ITEM]]))).toMatchObject({
      status: "error",
      error: "That quiz no longer exists.",
    });
    expect(await publishDraftsAction(BANK, IDLE, form([]))).toMatchObject({ status: "error" });
    expect(requireWriter).not.toHaveBeenCalled();
  });

  it("stops at the publish limit", async () => {
    checkRateLimit.mockResolvedValue({ ok: false, error: RATE_LIMIT_ERRORS.limited });
    const state = await publishDraftsAction(BANK, IDLE, form([[PUBLISH_ALL, "1"]]));
    expect(state).toEqual({ status: "error", error: RATE_LIMIT_ERRORS.limited, refusals: [] });
    expect(publishDrafts).not.toHaveBeenCalled();
  });

  it("says when nothing was there, nothing published, or nothing could be read", async () => {
    publishDrafts.mockResolvedValue({ published: 0, refusals: [], more: false, failed: false });
    expect(await publishDraftsAction(BANK, IDLE, form([[PUBLISH_ALL, "1"]]))).toEqual({
      status: "error",
      error: PUBLISH_DRAFTS_ERRORS.none,
      refusals: [],
    });
    publishDrafts.mockResolvedValue({
      published: 0,
      refusals: ["1 question is not complete yet. Open it to see what is missing."],
      more: false,
      failed: false,
    });
    expect(await publishDraftsAction(BANK, IDLE, form([[PUBLISH_ALL, "1"]]))).toMatchObject({
      status: "error",
      error: "Nothing was published.",
    });
    publishDrafts.mockResolvedValue({ published: 0, refusals: [], more: false, failed: true });
    expect(await publishDraftsAction(BANK, IDLE, form([[PUBLISH_ALL, "1"]]))).toMatchObject({
      error: PUBLISH_DRAFTS_ERRORS.failed,
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
