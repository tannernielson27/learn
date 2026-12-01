import { startedElsewhere } from "@/lib/authoring/exportRoute";
import { isUuid } from "@/lib/authoring/ids";
import { authorForRoute } from "@/lib/authoring/session";
import { readClassProgress, readClassProgressTrend } from "@/lib/supabase/classProgress";
import { readClass } from "@/lib/supabase/classes";
import { buildClassProgress } from "./progress";
import { classProgressCsv, classProgressCsvFilename } from "./progressCsv";
import { classTrendCsv, classTrendCsvFilename } from "./trendCsv";

const NOT_FOUND = "That class was not found.";

/** UTF-8's byte order mark: without it a spreadsheet may read "Zoë" as "ZoÃ«". */
const BOM = "﻿";

const refuse = (status: number, error: string): Response =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

interface CsvFile {
  csv: string;
  filename: string;
}

type Author = Extract<Awaited<ReturnType<typeof authorForRoute>>, { status: "ok" }>;

/**
 * The checks both of a class's CSVs make, in order: a uuid, started from LeaRN itself, a teacher,
 * and the class read as that teacher first (row level security), so a class of another workspace
 * is answered exactly like an id that never existed. `make` then reads through functions that
 * answer only that same teacher. The files carry students' names, addresses and scores, so they
 * are never cached and never started from another site with the teacher's cookies riding along.
 */
async function classCsvDownload(
  request: Request,
  classId: string,
  make: (supabase: Author["supabase"], className: string) => Promise<CsvFile>,
): Promise<Response> {
  if (!isUuid(classId)) return refuse(404, NOT_FOUND);
  if (startedElsewhere(request)) return refuse(403, "Download the progress from LeaRN itself.");

  const author = await authorForRoute();
  if (author.status === "signed_out") return refuse(401, "Sign in to download the progress.");
  if (author.status === "forbidden") return refuse(403, "Only teachers can download progress.");

  let file: CsvFile;
  try {
    const detail = await readClass(author.supabase, classId);
    if (!detail) return refuse(404, NOT_FOUND);
    file = await make(author.supabase, detail.name);
  } catch (error) {
    console.error("[class-progress] could not read a class's progress", {
      classId,
      message: error instanceof Error ? error.message : String(error),
    });
    return refuse(500, "The progress could not be read. Try again.");
  }

  return new Response(BOM + file.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Downloads a class's progress grid as CSV, as the session and assignment reports do theirs. */
export function classProgressCsvDownload(
  request: Request,
  classId: string,
  now: Date = new Date(),
): Promise<Response> {
  return classCsvDownload(request, classId, async (supabase, className) => ({
    csv: classProgressCsv(buildClassProgress(await readClassProgress(supabase, classId))),
    filename: classProgressCsvFilename(className, now),
  }));
}

/** Downloads a class over time (#619) as CSV: the second file beside the grid's. */
export function classTrendCsvDownload(
  request: Request,
  classId: string,
  now: Date = new Date(),
): Promise<Response> {
  return classCsvDownload(request, classId, async (supabase, className) => ({
    csv: classTrendCsv(await readClassProgressTrend(supabase, classId)),
    filename: classTrendCsvFilename(className, now),
  }));
}
