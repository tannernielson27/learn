import { readLandingEntry } from "@/lib/auth/visitor";

/**
 * The first link of the landing and pricing pages for whoever is asking (2026-12 compute pass).
 * Both pages are prerendered with the visitor's entry; only a browser that holds a session cookie
 * (`looksSignedIn`) asks here, once per page view, and swaps in what this answers. The same read
 * the pages made on every view before (`readLandingEntry`: one claims check, one profile row),
 * failures included, which read as signed out. Per person, so nothing may cache it.
 */
export async function GET(): Promise<Response> {
  return Response.json(await readLandingEntry(), {
    headers: { "cache-control": "private, no-store" },
  });
}
