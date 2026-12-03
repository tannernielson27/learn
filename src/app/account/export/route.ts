import { accountExportResponse } from "@/lib/account/exportRoute";

/** "Download your data" (#706): the signed-in person's data as one JSON file. See accountExportResponse. */
export async function GET(request: Request): Promise<Response> {
  return accountExportResponse(request);
}
