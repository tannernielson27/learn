import { screen, waitFor } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { HISTORY_LOADING } from "../ItemHistory";

/**
 * Opens History and resolves once its panel has loaded. The opened panel is its own chunk
 * (next/dynamic), so the first open in a test file shows a placeholder until the module arrives.
 */
export async function openHistory(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole("button", { name: "History", expanded: false }));
  await waitFor(
    () => {
      if (screen.queryByText(HISTORY_LOADING)) throw new Error("The history is still loading.");
    },
    // A ceiling, not a delay, as in renderersLoaded: the first import is transformed on demand.
    { timeout: 10_000 },
  );
}
