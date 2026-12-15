/**
 * Runs `ask` at once and then every `intervalMs`, but only while the tab is visible (#323).
 *
 * The host console's three polls (the tally, the results panel and the progress board) each call
 * this from inside their own effect, in place of `ask(); setInterval(ask, intervalMs)`, and call
 * what it returns from their cleanup. While the tab is visible nothing differs from that pair. While
 * it is hidden nothing is asked; when it comes back, `ask` runs once at once and the cadence starts
 * again from there. A tab that is hidden when the poll starts asks nothing until it is shown.
 *
 * It does nothing to the Realtime channel, which must stay open while the tab is hidden: closing it
 * would mark every student Away. Guarding a resolve that lands after cleanup stays with the caller.
 */
export function pollWhileVisible(ask: () => void, intervalMs: number): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;

  const resume = () => {
    if (timer !== null) return;
    ask();
    timer = setInterval(ask, intervalMs);
  };
  const pause = () => {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
  };
  const follow = () => {
    if (document.visibilityState === "hidden") pause();
    else resume();
  };

  document.addEventListener("visibilitychange", follow);
  follow();
  return () => {
    document.removeEventListener("visibilitychange", follow);
    pause();
  };
}

/**
 * Asks on `pollWhileVisible`'s terms until one ask lands, and then never again (compute pass
 * 2026-12; retry #726).
 *
 * For the polls above once nothing they count can change any more — the room is paused or its
 * answer is showing, and the database refuses every answer until it moves on: one last ask so the
 * final number is right, and then nothing. `ask` resolves true when its read landed; one that
 * resolves false or rejects is made again on the cadence, as the poll would have, so a final
 * number is never left wrong by one failed read. No second ask goes out while one is still out.
 * Call what it returns from the effect's cleanup.
 */
export function askUntilLanded(ask: () => Promise<boolean>, intervalMs: number): () => void {
  let landed = false;
  let out = false;
  let stop: () => void = () => {};
  const attempt = () => {
    if (landed || out) return;
    out = true;
    void ask()
      .catch(() => false)
      .then((ok) => {
        out = false;
        if (ok && !landed) {
          landed = true;
          stop();
        }
      });
  };
  stop = pollWhileVisible(attempt, intervalMs);
  return () => {
    landed = true;
    stop();
  };
}

/**
 * `pollWhileVisible` while `polling`, and `askUntilLanded` otherwise. `ask` resolves whether its
 * read landed; the poll asks on the cadence either way.
 */
export function pollOrAskOnce(
  ask: () => Promise<boolean>,
  intervalMs: number,
  polling: boolean,
): () => void {
  return polling ? pollWhileVisible(() => void ask(), intervalMs) : askUntilLanded(ask, intervalMs);
}
