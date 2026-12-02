import { buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { formatSessionDate } from "@/components/live/report/formatDate";
import { classTrendCsvPath } from "@/lib/classes/classes";
import {
  FEW_ANSWERS_TEXT,
  TREND_EMPTY_TEXT,
  type ClassTrend,
  type StepTrend,
  type TrendActivity,
  type TrendPoint,
} from "@/lib/classes/trend";
import { formatPercent } from "@/lib/live/reportFormat";

export interface ClassTrendSectionProps {
  classId: string;
  /** Built on the server by `buildClassTrend`; null when it could not be read. */
  trend: ClassTrend | null;
}

const SUBHEADING = "text-base font-bold text-ink-1";
const MINOR_HEADING = "text-sm font-bold text-ink-1";

const KIND_LABELS: Record<TrendActivity["kind"], string> = {
  session: "Live session",
  assignment: "Assignment",
};

/** "64%", and "(few answers)" when fewer than five students are behind it. */
const figure = (point: TrendPoint | null) =>
  point === null
    ? formatPercent(null)
    : `${formatPercent(point.percent)}${point.few ? ` (${FEW_ANSWERS_TEXT})` : ""}`;

/** The step's points by activity, so every row's columns line up with the same activities. */
const pointsByActivity = (step: StepTrend) =>
  new Map(step.points.map((point) => [point.activityId, point]));

/**
 * One step's class percent at each activity, a column each in date order: the chart's one neutral
 * ink, filled to the percent (transform only). A point from few answers is an outline instead of
 * a fill, and the words beside it and the table say so too, so neither shape nor colour is the
 * only cue. Hidden from a screen reader, which reads the same figures in the table.
 */
function StepChart({
  step,
  activities,
}: {
  step: StepTrend;
  activities: readonly TrendActivity[];
}) {
  const points = pointsByActivity(step);
  return (
    <div aria-hidden="true" data-testid="trend-chart" className="flex h-10 min-w-0 items-end gap-1">
      {activities.map((activity) => {
        const point = points.get(activity.id);
        const share = Math.min(Math.max(point?.percent ?? 0, 0), 100) / 100;
        return (
          <span
            key={activity.id}
            data-few={point?.few ? "true" : undefined}
            className={`relative h-full max-w-6 min-w-1 flex-1 overflow-hidden rounded-xs ${
              point?.few ? "border border-dashed border-ink-2" : "bg-chart-track"
            }`}
          >
            {point && !point.few && point.percent !== null ? (
              <span
                data-testid="trend-bar"
                className="absolute inset-0 origin-bottom bg-chart-bar"
                style={{ transform: `scaleY(${share})` }}
              />
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

function StepTable({ trend }: { trend: ClassTrend }) {
  const label = "Each clinical judgment step over time";
  return (
    <details className="group">
      <summary className="tap-target inline-flex cursor-pointer items-center rounded-sm text-sm font-medium text-accent-ink hover:underline">
        Show the figures as a table
      </summary>
      <div
        role="region"
        aria-label={label}
        tabIndex={0}
        className="mt-3 max-w-full overflow-x-auto rounded-sm border border-line bg-surface-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <table className="tabular w-full border-collapse text-sm">
          <caption className="sr-only">{label}</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-10 border-b border-line-strong bg-surface-1 px-3 py-2 text-left align-bottom font-medium text-ink-2"
              >
                Clinical judgment step
              </th>
              {trend.activities.map((activity) => (
                <th
                  key={activity.id}
                  scope="col"
                  className="min-w-[7.5rem] border-b border-line-strong px-3 py-2 text-left align-bottom font-medium text-ink-2"
                >
                  <span className="block text-xs">{KIND_LABELS[activity.kind]}</span>
                  <span className="line-clamp-2 max-w-[10rem] break-words text-ink-1">
                    {activity.title}
                  </span>
                  <span className="block text-xs font-normal">
                    {activity.kind === "assignment" ? "Closes " : ""}
                    {formatSessionDate(activity.occurredAt)}
                  </span>
                </th>
              ))}
              <th
                scope="col"
                className="min-w-[10rem] border-b border-line-strong px-3 py-2 text-left align-bottom font-medium text-ink-2"
              >
                Change
              </th>
            </tr>
          </thead>
          <tbody>
            {trend.steps.map((step) => {
              const points = pointsByActivity(step);
              return (
                <tr key={step.step} className="border-b border-line last:border-b-0">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 max-w-[10rem] bg-surface-1 px-3 py-2 text-left align-middle font-medium break-words"
                  >
                    <span className="sr-only">{`Step ${step.step}: `}</span>
                    {step.label}
                  </th>
                  {trend.activities.map((activity) => {
                    const point = points.get(activity.id);
                    return (
                      <td key={activity.id} className="px-3 py-2 align-middle whitespace-nowrap">
                        {point ? (
                          <>
                            <span className="font-mono font-semibold text-ink-1">
                              {formatPercent(point.percent)}
                            </span>
                            {point.few ? (
                              <>
                                {" "}
                                <span className="block text-xs text-ink-2">{FEW_ANSWERS_TEXT}</span>
                              </>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-ink-2">Not asked</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 align-middle text-ink-1">{step.changeText}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function CategoryTable({ trend }: { trend: ClassTrend }) {
  const label = "By client needs category";
  return (
    <section aria-labelledby="trend-category-heading" className="flex min-w-0 flex-col gap-3">
      <h4 id="trend-category-heading" className={MINOR_HEADING}>
        {label}
      </h4>
      <div className="max-w-full overflow-x-auto rounded-sm border border-line bg-surface-1">
        <table className="tabular w-full border-collapse text-sm">
          <caption className="sr-only">{label}</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="border-b border-line-strong px-3 py-2 text-left font-medium text-ink-2"
              >
                Client needs category
              </th>
              <th
                scope="col"
                className="border-b border-line-strong px-3 py-2 text-right font-medium whitespace-nowrap text-ink-2"
              >
                Answers
              </th>
              <th
                scope="col"
                className="w-2/5 border-b border-line-strong px-3 py-2 text-left font-medium whitespace-nowrap text-ink-2"
              >
                Class percent
              </th>
            </tr>
          </thead>
          <tbody>
            {trend.categories.map((category) => (
              <tr key={category.label} className="border-b border-line last:border-b-0">
                <th scope="row" className="px-3 py-2 text-left align-middle font-medium">
                  {category.label}
                </th>
                <td className="px-3 py-2 text-right align-middle font-mono text-ink-1">
                  {category.answers}
                </td>
                <td className="px-3 py-2 align-middle">
                  <span className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[4rem_minmax(0,1fr)]">
                    <span
                      className={
                        category.covered
                          ? "font-mono font-semibold text-ink-1"
                          : "col-span-2 text-ink-2"
                      }
                    >
                      {category.text}
                    </span>
                    {category.covered ? (
                      <span
                        aria-hidden="true"
                        className="h-2 overflow-hidden rounded-full bg-chart-track"
                      >
                        <span
                          className="motion-grow block h-full origin-left rounded-full bg-chart-bar"
                          style={{
                            transform: `scaleX(${Math.min(Math.max(category.percent ?? 0, 0), 100) / 100})`,
                          }}
                        />
                      </span>
                    ) : null}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-ink-2">
        Answers are every scored answer in the category this term. A question tagged with two
        categories counts under both.
      </p>
    </section>
  );
}

/**
 * The class over time (#619), on the Progress tab: the weakest step now, a row per clinical
 * judgment step with the class percent at each live session and assignment in date order, its
 * first and latest figure and the change in words, every figure again in a table, and the client
 * needs categories weakest first. It only draws: `buildClassTrend` worked everything out.
 */
export function ClassTrendSection({ classId, trend }: ClassTrendSectionProps) {
  return (
    <section aria-labelledby="trend-heading" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h3 id="trend-heading" className={SUBHEADING}>
          Over time
        </h3>
        {trend === null ? null : (
          <a href={classTrendCsvPath(classId)} download className={buttonClasses({ size: "sm" })}>
            Download over time CSV
          </a>
        )}
      </div>

      {trend === null ? (
        <Notice role="alert" live={false}>
          The trend could not be loaded. Reload the page to try again.
        </Notice>
      ) : (
        <>
          {trend.enough ? (
            <>
              {trend.lowestText ? (
                <p data-testid="trend-lowest" className="font-semibold text-ink-1">
                  {trend.lowestText}
                </p>
              ) : null}
              <ul className="flex flex-col divide-y divide-line border-y border-line">
                {trend.steps.map((step) => (
                  <li
                    key={step.step}
                    data-testid="trend-step"
                    className="grid gap-x-4 gap-y-2 py-3 sm:grid-cols-[11rem_minmax(0,1fr)_15rem] sm:items-center"
                  >
                    <span className="text-sm font-medium text-ink-1">
                      <span className="sr-only">{`Step ${step.step}: `}</span>
                      {step.label}
                    </span>
                    <StepChart step={step} activities={trend.activities} />
                    <span className="text-sm text-ink-2">
                      {step.first ? (
                        <span className="block text-ink-1">
                          {`First ${figure(step.first)}, latest ${figure(step.latest)}`}
                        </span>
                      ) : null}
                      <span className="block">{step.changeText}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-ink-2">
                Each column is a live session or a closed assignment, oldest first, filled to the
                class percent. An outlined column had fewer than 5 students answering (few answers)
                and is left out of the change.
              </p>
              <StepTable trend={trend} />
            </>
          ) : (
            <p className="text-ink-2">{TREND_EMPTY_TEXT}</p>
          )}
          <CategoryTable trend={trend} />
        </>
      )}
    </section>
  );
}
