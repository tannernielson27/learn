"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ACCOUNT_EXPORT_PATH } from "@/lib/auth/accountPaths";

export { ACCOUNT_EXPORT_PATH };

const FALLBACK_NAME = "learn-data.json";
const NOT_DOWNLOADED = "Your data could not be downloaded just now. Try again in a few minutes.";

/** The file name the route gave, if it is one of ours; otherwise a plain one. */
export function filenameFrom(disposition: string | null): string {
  const name = disposition?.match(/filename="([^"]+)"/)?.[1];
  return name && /^learn-data-\d{4}-\d{2}-\d{2}\.json$/.test(name) ? name : FALLBACK_NAME;
}

async function reasonOf(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    const error = (body as { error?: unknown } | null)?.error;
    return typeof error === "string" && error.trim() !== "" ? error : NOT_DOWNLOADED;
  } catch {
    return NOT_DOWNLOADED;
  }
}

type DownloadState =
  { kind: "idle" } | { kind: "busy" } | { kind: "done" } | { kind: "refused"; reason: string };

/**
 * "Download your data" (#706). Fetches the file from the route and saves it, so a refusal (too
 * soon, demo account) is said here, under the button, in the route's own words, instead of
 * opening a bare error page.
 */
export function DownloadDataButton() {
  const [state, setState] = useState<DownloadState>({ kind: "idle" });

  async function download() {
    setState({ kind: "busy" });
    try {
      const response = await fetch(ACCOUNT_EXPORT_PATH, {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setState({ kind: "refused", reason: await reasonOf(response) });
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = filenameFrom(response.headers.get("content-disposition"));
      link.click();
      URL.revokeObjectURL(url);
      setState({ kind: "done" });
    } catch {
      setState({ kind: "refused", reason: NOT_DOWNLOADED });
    }
  }

  return (
    <div>
      <Button busy={state.kind === "busy"} onClick={download}>
        Download your data
      </Button>
      {state.kind === "done" ? (
        <p role="status" className="mt-3 text-ink-2">
          Your file is downloading.
        </p>
      ) : null}
      {state.kind === "refused" ? (
        <p role="alert" className="mt-3 text-ink-1">
          {state.reason}
        </p>
      ) : null}
    </div>
  );
}
