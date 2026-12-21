import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveHostTransport } from "@/lib/live";
import {
  CONFORMANCE_CORRECT,
  CONFORMANCE_ITEMS,
  CONFORMANCE_WRONG,
} from "@/lib/live/roomConformance";
import { createFakeRoom, type FakeRoom } from "@/lib/liveSupabase/testing/supabaseRoom";
import { liveTopic } from "@/lib/liveSupabase/wire";
import type { Item } from "@/lib/ngn/schemas";
import { StudentRoom } from "./StudentRoom";

/**
 * The compute pass (2026-12), phone side: what one phone costs at the end of a session, and proof
 * that the student sees exactly the end screen they always did. Driven over the real participant
 * transport, the real view route and the fake stack.
 */

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const SESSION_ID = "00000000-0000-4000-8000-00000000e4d0";

/** Content ids are row ids in the database (every import writes it); the fake numbers rows so. */
const ITEMS: Item[] = CONFORMANCE_ITEMS.map((item, index) => ({
  ...item,
  id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
}));
const [FIRST, SECOND] = ITEMS as [Item, Item, ...Item[]];

const viewCalls = (live: FakeRoom) =>
  live.stack.wire.filter((entry) => entry.kind === "http" && entry.label === "POST /api/live/view")
    .length;

/** The phone's own channel; the helper tab that answers has left by the time this is read. */
const phoneChannels = (live: FakeRoom) => live.stack.openChannels(liveTopic(SESSION_ID), "anon");

async function settle(live: FakeRoom) {
  await act(async () => {
    await live.settle();
  });
}

/** A room with Ada in it, her phone on the play page, and the host's console open. */
async function room(mode?: "student_paced") {
  const live = createFakeRoom({
    items: ITEMS,
    code: "LEARN7",
    sessionId: SESSION_ID,
    ...(mode === undefined ? {} : { mode }),
  });
  const host: LiveHostTransport = live.host();
  await host.open();

  const joining = live.participant();
  await joining.join(live.code, { displayName: "Ada" });
  await live.settle();
  const participantId = live.stack.participants[0]!.id;
  await joining.leave();
  await live.settle();

  const initial = await live.currentState();
  const view = render(
    <StudentRoom
      sessionId={SESSION_ID}
      title="Cardiac basics"
      displayName="Ada"
      participantId={participantId}
      joinedAt={live.identityOf(participantId).joinedAt}
      initial={initial}
      channel={{ token: "", expiresAt: 0 }}
      connect={() => live.resuming(participantId)}
    />,
  );
  await settle(live);

  /** Answers from another tab of the same browser, so the screen learns of it from the room. */
  const answer = async (item: Item, response: typeof CONFORMANCE_CORRECT) => {
    const other = live.resuming(participantId);
    await other.resume(live.identityOf(participantId));
    await other.submit(item.id, response);
    await other.leave();
    await settle(live);
  };
  const move = async (to: () => Promise<unknown>) => {
    await act(async () => {
      await to();
      await live.settle();
    });
  };
  return { live, host, view, answer, move };
}

beforeEach(() => {
  window.sessionStorage.clear();
  refresh.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * The end screens as the phone drew them before this pass, recorded from `main` at 365b3e1 by
 * this same test: after a reveal, when the phone fetched the view for the end; and while answers
 * were coming in, when it did not. Two questions answered of three, one of them right.
 */
const END_SCREEN_AFTER_A_REVEAL =
  '<div class="flex flex-1 flex-col"><p data-testid="phone-announcement" aria-live="polite" class="sr-only"><span>Your teacher has ended the live session.</span></p><header class="sticky top-[var(--record-sticky-top,0px)] z-1 -mx-[var(--record-gutter,1rem)] flex flex-col gap-2.5 border-b border-line bg-surface-1 px-5 pt-3.5 pb-3 [@media(max-height:479px)]:flex-row [@media(max-height:479px)]:items-center [@media(max-height:479px)]:gap-4 [@media(max-height:479px)]:py-1.5"><div class="flex min-w-0 items-center justify-between gap-3 text-sm [@media(max-height:479px)]:contents"><div class="min-w-0"><h1 class="truncate font-semibold text-ink-1">Cardiac basics</h1></div><p role="status" data-status="connected" class="inline-flex items-center gap-2 text-sm text-ink-2 shrink-0 [@media(max-height:479px)]:order-last"><span aria-hidden="true" class="size-2.5 shrink-0 rounded-full bg-accent"></span>Connected</p></div></header><section aria-labelledby="phone-state-heading" class="flex flex-1 flex-col justify-center gap-5 py-10"><h2 id="phone-state-heading" class="font-read text-3xl leading-tight text-ink-1">This live session has ended.</h2><dl class="grid grid-cols-2 gap-3"><div class="flex flex-col-reverse rounded-md border border-line bg-surface-1 p-4"><dt class="mt-1 text-sm text-ink-2">answered</dt><dd class="font-mono text-3xl font-bold tabular">2<span class="text-lg font-medium text-ink-2">/3</span></dd></div><div class="flex flex-col-reverse rounded-md border border-line bg-surface-1 p-4"><dt class="mt-1 text-sm text-ink-2">all correct</dt><dd class="font-mono text-3xl font-bold tabular">1<span class="text-lg font-medium text-ink-2">/2</span></dd></div></dl><section aria-labelledby="worth-heading" class="flex flex-col gap-2.5"><h3 id="worth-heading" class="font-bold text-ink-1">Worth another look</h3><ul class="overflow-hidden rounded-md border border-line bg-surface-1"><li class="flex justify-between gap-3 border-b border-line px-4 py-3 last:border-b-0"><span>Question 2</span><span class="font-mono text-sm font-semibold whitespace-nowrap text-ink-2">Not correct</span></li></ul></section><div class="mt-2"><a class="relative inline-flex items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap select-none press transition-[background-color,border-color,color,opacity,scale] duration-fast ease-out-expo tap-target disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-2 bg-surface-1 text-ink-1 border border-field-border hover:bg-surface-2 active:bg-surface-2 min-h-(--button-height-lg) px-6 text-lg w-full" href="/join">Join another live session</a></div></section></div>';
const END_SCREEN_WHILE_ANSWERING =
  '<div class="flex flex-1 flex-col"><p data-testid="phone-announcement" aria-live="polite" class="sr-only"><span>Your teacher has ended the live session.</span></p><header class="sticky top-[var(--record-sticky-top,0px)] z-1 -mx-[var(--record-gutter,1rem)] flex flex-col gap-2.5 border-b border-line bg-surface-1 px-5 pt-3.5 pb-3 [@media(max-height:479px)]:flex-row [@media(max-height:479px)]:items-center [@media(max-height:479px)]:gap-4 [@media(max-height:479px)]:py-1.5"><div class="flex min-w-0 items-center justify-between gap-3 text-sm [@media(max-height:479px)]:contents"><div class="min-w-0"><h1 class="truncate font-semibold text-ink-1">Cardiac basics</h1></div><p role="status" data-status="connected" class="inline-flex items-center gap-2 text-sm text-ink-2 shrink-0 [@media(max-height:479px)]:order-last"><span aria-hidden="true" class="size-2.5 shrink-0 rounded-full bg-accent"></span>Connected</p></div></header><section aria-labelledby="phone-state-heading" class="flex flex-1 flex-col justify-center gap-5 py-10"><h2 id="phone-state-heading" class="font-read text-3xl leading-tight text-ink-1">This live session has ended.</h2><dl class="grid grid-cols-2 gap-3"><div class="flex flex-col-reverse rounded-md border border-line bg-surface-1 p-4"><dt class="mt-1 text-sm text-ink-2">answered</dt><dd class="font-mono text-3xl font-bold tabular">1<span class="text-lg font-medium text-ink-2">/3</span></dd></div><div class="flex flex-col-reverse rounded-md border border-line bg-surface-1 p-4"><dt class="mt-1 text-sm text-ink-2">all correct</dt><dd class="font-mono text-3xl font-bold tabular">1<span class="text-lg font-medium text-ink-2">/1</span></dd></div></dl><div class="mt-2"><a class="relative inline-flex items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap select-none press transition-[background-color,border-color,color,opacity,scale] duration-fast ease-out-expo tap-target disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-2 bg-surface-1 text-ink-1 border border-field-border hover:bg-surface-2 active:bg-surface-2 min-h-(--button-height-lg) px-6 text-lg w-full" href="/join">Join another live session</a></div></section></div>';

/** Recorded from `main` at 365b3e1 by this same test: nothing answered, so no tally. */
const END_SCREEN_FROM_THE_LOBBY =
  '<div class="flex flex-1 flex-col"><p data-testid="phone-announcement" aria-live="polite" class="sr-only"><span>Your teacher has ended the live session.</span></p><header class="sticky top-[var(--record-sticky-top,0px)] z-1 -mx-[var(--record-gutter,1rem)] flex flex-col gap-2.5 border-b border-line bg-surface-1 px-5 pt-3.5 pb-3 [@media(max-height:479px)]:flex-row [@media(max-height:479px)]:items-center [@media(max-height:479px)]:gap-4 [@media(max-height:479px)]:py-1.5"><div class="flex min-w-0 items-center justify-between gap-3 text-sm [@media(max-height:479px)]:contents"><div class="min-w-0"><h1 class="truncate font-semibold text-ink-1">Cardiac basics</h1></div><p role="status" data-status="connected" class="inline-flex items-center gap-2 text-sm text-ink-2 shrink-0 [@media(max-height:479px)]:order-last"><span aria-hidden="true" class="size-2.5 shrink-0 rounded-full bg-accent"></span>Connected</p></div></header><section aria-labelledby="phone-state-heading" class="flex flex-1 flex-col justify-center gap-5 py-10"><h2 id="phone-state-heading" class="font-read text-3xl leading-tight text-ink-1">This live session has ended.</h2><div class="mt-2"><a class="relative inline-flex items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap select-none press transition-[background-color,border-color,color,opacity,scale] duration-fast ease-out-expo tap-target disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-2 bg-surface-1 text-ink-1 border border-field-border hover:bg-surface-2 active:bg-surface-2 min-h-(--button-height-lg) px-6 text-lg w-full" href="/join">Join another live session</a></div></section></div>';
/** Recorded from `main` at 365b3e1 by this same test, in a student-paced room. */
const END_SCREEN_STUDENT_PACED =
  '<div class="flex flex-1 flex-col"><p data-testid="phone-announcement" aria-live="polite" class="sr-only"><span>Your teacher has ended the live session.</span></p><header class="sticky top-[var(--record-sticky-top,0px)] z-1 -mx-[var(--record-gutter,1rem)] flex flex-col gap-2.5 border-b border-line bg-surface-1 px-5 pt-3.5 pb-3 [@media(max-height:479px)]:flex-row [@media(max-height:479px)]:items-center [@media(max-height:479px)]:gap-4 [@media(max-height:479px)]:py-1.5"><div class="flex min-w-0 items-center justify-between gap-3 text-sm [@media(max-height:479px)]:contents"><div class="min-w-0"><h1 class="truncate font-semibold text-ink-1">Cardiac basics</h1></div><p role="status" data-status="connected" class="inline-flex items-center gap-2 text-sm text-ink-2 shrink-0 [@media(max-height:479px)]:order-last"><span aria-hidden="true" class="size-2.5 shrink-0 rounded-full bg-accent"></span>Connected</p></div></header><section aria-labelledby="phone-state-heading" class="flex flex-1 flex-col justify-center gap-5 py-10"><h2 id="phone-state-heading" class="font-read text-3xl leading-tight text-ink-1">This live session has ended.</h2><div class="mt-2"><a class="relative inline-flex items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap select-none press transition-[background-color,border-color,color,opacity,scale] duration-fast ease-out-expo tap-target disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-2 bg-surface-1 text-ink-1 border border-field-border hover:bg-surface-2 active:bg-surface-2 min-h-(--button-height-lg) px-6 text-lg w-full" href="/join">Join another live session</a></div></section></div>';

describe("a phone at the end of a session (compute pass 2026-12)", () => {
  it("ending with an answer showing: no view call, the channel closes, the same end screen", async () => {
    const { live, host, view, answer, move } = await room();
    await move(() => host.start());
    await answer(FIRST, CONFORMANCE_CORRECT);
    await move(() => host.reveal());
    await move(() => host.advance());
    await answer(SECOND, CONFORMANCE_WRONG);
    await move(() => host.reveal());
    expect(phoneChannels(live)).toBe(1);

    const before = viewCalls(live);
    await move(() => host.end());

    expect(viewCalls(live) - before).toBe(0);
    expect(phoneChannels(live)).toBe(0);
    expect(view.container.innerHTML).toBe(END_SCREEN_AFTER_A_REVEAL);
    expect(screen.getByText("This live session has ended.")).toBeInTheDocument();
  });

  it("ending while answers are coming in: no view call, the channel closes, the same end screen", async () => {
    const { live, host, view, answer, move } = await room();
    await move(() => host.start());
    await answer(FIRST, CONFORMANCE_CORRECT);
    await move(() => host.reveal());
    await move(() => host.advance());
    expect(phoneChannels(live)).toBe(1);

    const before = viewCalls(live);
    await move(() => host.end());

    expect(viewCalls(live) - before).toBe(0);
    expect(phoneChannels(live)).toBe(0);
    expect(view.container.innerHTML).toBe(END_SCREEN_WHILE_ANSWERING);
  });

  it("asks nothing more once ended, even when the page is shown again", async () => {
    const { live, host, move } = await room();
    await move(() => host.start());
    await move(() => host.reveal());
    await move(() => host.end());

    const before = viewCalls(live);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      await live.settle();
    });
    expect(viewCalls(live) - before).toBe(0);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("reveal then end, the reveal's read still in flight at the end: the same end screen", async () => {
    const { live, host, view, answer, move } = await room();
    await move(() => host.start());
    await answer(FIRST, CONFORMANCE_CORRECT);
    await move(() => host.reveal());
    await move(() => host.advance());
    await answer(SECOND, CONFORMANCE_WRONG);

    const release = live.holdViews();
    const before = viewCalls(live);
    await move(() => host.reveal());
    // The reveal's read has been answered by the server and has not reached the phone.
    expect(viewCalls(live) - before).toBe(1);
    await move(() => host.end());
    await act(async () => {
      release();
      await live.settle();
    });

    // The one read that was already on its way, and none for the end.
    expect(viewCalls(live) - before).toBe(1);
    expect(phoneChannels(live)).toBe(0);
    expect(view.container.innerHTML).toBe(END_SCREEN_AFTER_A_REVEAL);
  });

  it("ending from the lobby: no view call, the same end screen", async () => {
    const { live, host, view, move } = await room();
    const before = viewCalls(live);
    await move(() => host.end());

    expect(viewCalls(live) - before).toBe(0);
    expect(phoneChannels(live)).toBe(0);
    expect(view.container.innerHTML).toBe(END_SCREEN_FROM_THE_LOBBY);
  });

  it("ending a student-paced session: the same end screen", async () => {
    const { live, host, view, answer, move } = await room("student_paced");
    await move(() => host.start());
    await answer(FIRST, CONFORMANCE_CORRECT);
    await move(() => host.reveal());
    await move(() => host.end());

    expect(phoneChannels(live)).toBe(0);
    expect(view.container.innerHTML).toBe(END_SCREEN_STUDENT_PACED);
  });
});
