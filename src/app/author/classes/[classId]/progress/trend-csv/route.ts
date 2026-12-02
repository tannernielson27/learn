import { classTrendCsvDownload } from "@/lib/classes/progressCsvRoute";

/** Downloads a class over time as CSV (#619). See classTrendCsvDownload. */
export async function GET(
  request: Request,
  context: RouteContext<"/author/classes/[classId]/progress/trend-csv">,
): Promise<Response> {
  const { classId } = await context.params;
  return classTrendCsvDownload(request, classId);
}
