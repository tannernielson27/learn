/** Where a student practises a quiz (#241), and how far along the Practice list says they are. */
export function practicePath(bankId: string): string {
  return `/learn/practice/${bankId}`;
}

/** Where a run of only the questions a student missed is played (20261023020000). */
export function missedPracticePath(runId: string): string {
  return `/learn/practice/missed/${runId}`;
}

/** Where a sitting of the student's review list is played (#628). */
export function reviewPath(runId: string): string {
  return `/learn/review/${runId}`;
}

const questionsLabel = (count: number): string =>
  count === 1 ? "1 question" : `${count} questions`;

/** "12 questions", "3 of 12 done", or "All 12 done". */
export function practiceProgressLabel(bank: { itemCount: number; answered: number }): string {
  if (bank.answered <= 0) return questionsLabel(bank.itemCount);
  if (bank.answered >= bank.itemCount) return `All ${bank.itemCount} done`;
  return `${bank.answered} of ${bank.itemCount} done`;
}
