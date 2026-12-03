import { startedElsewhere } from "@/lib/authoring/exportRoute";
import { readDemoAccount } from "@/lib/auth/demoAccount";
import { readViewer, type Viewer } from "@/lib/classes/viewer";
import {
  accountExportFilename,
  gatherAccountExport,
  serializeAccountExport,
  type AccountExportResult,
  type ExportProfile,
} from "./exportData";
import {
  ACCOUNT_EXPORT_LIMIT,
  takeAccountExport,
  type AccountExportAllowance,
} from "./exportLimit";

/** What the Your data section shows when a download is refused. Plain sentences, no emoji. */
export const ACCOUNT_EXPORT_MESSAGES = {
  elsewhere: "Download your data from LeaRN itself.",
  signIn: "Sign in to download your data.",
  demo: "The demo account is shared, so it has no data of its own to download.",
  tooSoon:
    "You downloaded your data in the last 10 minutes. Your file has everything; you can download it again after that.",
  unavailable: "Downloads are paused for a moment. Try again in a few minutes.",
  failed: "Your data could not be gathered just now. Try again in 10 minutes.",
} as const;

export interface AccountExportDeps {
  viewer: () => Promise<Viewer>;
  /** The shared demo account's address, or null when there is none. */
  demoEmail: () => string | null;
  take: (userId: string) => Promise<AccountExportAllowance>;
  gather: (
    client: Extract<Viewer, { status: "signed_in" }>["supabase"],
    profile: ExportProfile,
    now: Date,
  ) => Promise<AccountExportResult>;
  now: () => Date;
}

const DEFAULT_DEPS: AccountExportDeps = {
  viewer: readViewer,
  demoEmail: () => readDemoAccount()?.email ?? null,
  take: (userId) => takeAccountExport(userId),
  gather: gatherAccountExport,
  now: () => new Date(),
};

// Every answer is never kept by a browser or a shared cache: the file holds keys for a teacher and
// answers for everyone, and a refusal is about one person at one moment.
const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;

function refuse(status: number, error: string, headers: Record<string, string> = {}): Response {
  return Response.json({ error }, { status, headers: { ...NO_STORE, ...headers } });
}

/**
 * GET /account/export (#706): the signed-in person's data as one JSON file. Refused when started
 * from another site, for a visitor, for the shared demo account, and more than once in ten
 * minutes. The limit is counted before anything is read, so a refusal costs the database nothing.
 */
export async function accountExportResponse(
  request: Request,
  deps: AccountExportDeps = DEFAULT_DEPS,
): Promise<Response> {
  if (startedElsewhere(request)) return refuse(403, ACCOUNT_EXPORT_MESSAGES.elsewhere);

  const viewer = await deps.viewer();
  if (viewer.status === "signed_out") return refuse(401, ACCOUNT_EXPORT_MESSAGES.signIn);
  // Everyone who taps "Use the demo account" shares it: its data is nobody's to take away.
  if (deps.demoEmail() === viewer.email.toLowerCase()) {
    return refuse(403, ACCOUNT_EXPORT_MESSAGES.demo);
  }

  const allowance = await deps.take(viewer.userId);
  if (allowance === "rate_limited") {
    return refuse(429, ACCOUNT_EXPORT_MESSAGES.tooSoon, {
      "Retry-After": String(ACCOUNT_EXPORT_LIMIT.windowMs / 1_000),
    });
  }
  if (allowance === "unavailable") return refuse(503, ACCOUNT_EXPORT_MESSAGES.unavailable);

  const now = deps.now();
  const result = await deps.gather(
    viewer.supabase,
    {
      userId: viewer.userId,
      email: viewer.email,
      role: viewer.role,
      displayName: viewer.displayName,
    },
    now,
  );
  if (!result.ok) return refuse(500, ACCOUNT_EXPORT_MESSAGES.failed);

  return new Response(serializeAccountExport(result.data), {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${accountExportFilename(now)}"`,
    },
  });
}
