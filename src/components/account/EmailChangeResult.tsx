"use client";

import { useSyncExternalStore } from "react";
import { Notice } from "@/components/ui/Notice";

/**
 * What an address change's link came back to say (#704). `/auth/confirm` sends the person to
 * `/account?email_change=<one|done|failed>#email` (`EMAIL_CHANGE_RESULT_PATHS`); anything else in
 * the query says nothing.
 */
const RESULTS: Record<string, string> = {
  one: "That address is confirmed. Open the link sent to the other address to finish.",
  done: "Your sign-in email is changed. Your other devices are signed out.",
  failed:
    "That link did not work. It may have been used already or expired. If the change is still waiting, cancel it and start again.",
};

// The query is read once the page is in the browser; the server draws nothing for it.
const subscribe = () => () => {};
const readResult = () => new URLSearchParams(window.location.search).get("email_change");
const noResult = () => null;

export function EmailChangeResult() {
  const result = useSyncExternalStore(subscribe, readResult, noResult);
  const words = result && Object.hasOwn(RESULTS, result) ? RESULTS[result] : null;
  if (!words) return null;
  return (
    <Notice role={result === "failed" ? "alert" : "status"} className="mb-4">
      {words}
    </Notice>
  );
}
