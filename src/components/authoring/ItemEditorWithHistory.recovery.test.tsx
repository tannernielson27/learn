import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURES } from "@/lib/ngn/fixtures";
import { multipleChoiceItemSchema } from "@/lib/ngn/schemas";
import { toItemRow } from "@/lib/supabase/itemRows";
import { editorFor, storedItemOf } from "./editorFor";
import { historyEntries } from "./historyEntries";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

// The real loader pulls in server actions. This one is a single field holding its own state, so an
// unmounted editor shows up as a lost edit.
vi.mock("./ItemEditorLoader", () => ({
  ItemEditorLoader: function StubLoader() {
    const [stem, setStem] = useState("Which finding needs follow-up?");
    return (
      <label>
        Question stem
        <input value={stem} onChange={(event) => setStem(event.target.value)} />
      </label>
    );
  },
}));

// The panel's chunk fails while `failures` is above zero: reading the export rejects the loader's
// `.then`, as a chunk that never arrived rejects `import()`.
const chunk = vi.hoisted(() => ({ failures: 0 }));
vi.mock("./ItemHistoryPanel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItemHistoryPanel")>();
  return {
    get ItemHistoryPanel() {
      if (chunk.failures > 0) {
        chunk.failures -= 1;
        throw new Error("Failed to load chunk /_next/static/chunks/secret.js");
      }
      return actual.ItemHistoryPanel;
    },
  };
});

const ITEM_ID = "3f0c9a52-8d4e-4f6b-9a41-6c2d7e8f9012";
const item = multipleChoiceItemSchema.parse({ ...FIXTURES.multiple_choice.canonical, id: ITEM_ID });
const row = {
  id: ITEM_ID,
  ...toItemRow({ ...item, version: 2, answerKey: { correctOptionId: "opt_b" } }),
};
const editor = editorFor(row.id, row.type, storedItemOf(row))!;
const entries = historyEntries(row, [
  {
    version: 1,
    created_at: "2026-09-18T10:00:00.000Z",
    snapshot: JSON.parse(JSON.stringify({ ...item, version: 1 })) as unknown,
  },
]);

const UNSAVED = "Which finding needs follow-up first?";

// Each test imports the page afresh: a loaded (or failed) chunk is remembered per module instance.
async function load() {
  vi.resetModules();
  const [{ ItemEditorWithHistory }, history] = await Promise.all([
    import("./ItemEditorWithHistory"),
    import("./ItemHistory"),
  ]);
  return { ItemEditorWithHistory, ...history };
}

async function setup() {
  const { ItemEditorWithHistory, HISTORY_FAILED } = await load();
  render(<ItemEditorWithHistory editor={editor} entries={entries} truncated={false} />);
  const user = userEvent.setup({ delay: null });
  const field = screen.getByRole("textbox", { name: "Question stem" });
  await user.clear(field);
  await user.type(field, UNSAVED);
  await user.click(screen.getByRole("button", { name: "History", expanded: false }));
  return { user, HISTORY_FAILED };
}

const versions = () =>
  screen.findByRole("list", { name: "Published versions" }, { timeout: 10_000 });

describe("ItemEditorWithHistory when the history chunk fails", () => {
  beforeEach(() => {
    // React reports every caught render error; the boundary is doing its job here.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    chunk.failures = 0;
    vi.restoreAllMocks();
  });

  it("shows the history (control: the normal path)", async () => {
    await setup();
    expect(await versions()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the editor and its unsaved edit, and Try again loads the history", async () => {
    chunk.failures = 1;
    const { user, HISTORY_FAILED } = await setup();

    const alert = await screen.findByRole("alert", {}, { timeout: 10_000 });
    expect(alert).toHaveTextContent(HISTORY_FAILED);
    expect(alert).not.toHaveTextContent(/chunk|secret|Error/);
    expect(screen.getByRole("textbox", { name: "Question stem" })).toHaveValue(UNSAVED);
    // The History button still controls something on the page.
    const toggle = screen.getByRole("button", { name: "History", expanded: true });
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toContainElement(alert);

    await user.click(within(alert.parentElement!).getByRole("button", { name: "Try again" }));

    expect(await versions()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Question stem" })).toHaveValue(UNSAVED);
  });

  it("announces the placeholder politely while the panel loads", async () => {
    const { HistoryLoading, HISTORY_LOADING } = await load();
    render(<HistoryLoading />);
    expect(screen.getByRole("status")).toHaveTextContent(HISTORY_LOADING);
  });
});
