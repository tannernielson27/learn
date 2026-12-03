"use client";

import { useActionState, useState } from "react";
import { FormError } from "@/components/auth/FormError";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { DeviceActionState, DevicesView } from "@/lib/account/devices";

type DeviceAction = (state: DeviceActionState, formData: FormData) => Promise<DeviceActionState>;

export interface SignedInDevicesProps {
  view: DevicesView;
  /** Signs out one other device; the form carries its `sessionId` and nothing else. */
  endDevice: DeviceAction;
  /** Signs out every device but this one. */
  endOthers: DeviceAction;
}

const IDLE: DeviceActionState = { status: "idle" };

/**
 * The Signed-in devices sub-block (#705): the person's own sessions, this one first, each with a
 * friendly name and two dates, and the ways to sign the others out. Never an address or a place.
 * After a sign-out the Server Function refreshes the page, so the list redraws from the database.
 */
export function SignedInDevices({ view, endDevice, endOthers }: SignedInDevicesProps) {
  const [oneState, oneAction, onePending] = useActionState(endDevice, IDLE);
  const [othersState, othersAction, othersPending] = useActionState(endOthers, IDLE);
  // Which row's button was pressed, so only that one shows busy.
  const [pendingId, setPendingId] = useState<string | null>(null);
  // The latest answer of either form is the one the person is reading.
  const [last, setLast] = useState<"one" | "others">("one");

  if (view.status === "shared") {
    return <p>The demo account is shared, so its devices are not listed here.</p>;
  }
  if (view.status === "unavailable") {
    return <p>Your devices could not be loaded just now. Reload the page to try again.</p>;
  }

  const others = view.devices.filter((device) => !device.current);
  const state = last === "one" ? oneState : othersState;
  const busy = onePending || othersPending;
  let done = "";
  if (state.status === "ended") {
    done = last === "one" ? "That device is signed out." : "Your other devices are signed out.";
  }

  return (
    <div>
      <p className="mb-4">
        Where your account is signed in now. A device you sign out has to sign in again within the
        hour.
      </p>
      <ul className="divide-y divide-line border-y border-line">
        {view.devices.map((device) => (
          <li
            key={device.id}
            className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium break-words text-ink-1">{device.label}</span>
                {device.current ? <Badge tone="accent">This device</Badge> : null}
              </p>
              <p className="mt-1 text-sm">
                {[device.signedIn, device.lastActive].filter(Boolean).join(" · ")}
              </p>
            </div>
            {device.current ? null : (
              <form
                action={oneAction}
                onSubmit={() => {
                  setPendingId(device.id);
                  setLast("one");
                }}
                className="shrink-0"
              >
                <input type="hidden" name="sessionId" value={device.id} />
                <Button
                  type="submit"
                  size="sm"
                  busy={onePending && pendingId === device.id}
                  disabled={busy && pendingId !== device.id}
                  aria-label={`Sign out ${device.label}`}
                >
                  Sign out
                </Button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {others.length > 0 ? (
        <form action={othersAction} onSubmit={() => setLast("others")} className="mt-4">
          <Button type="submit" busy={othersPending} disabled={onePending}>
            Sign out everywhere else
          </Button>
        </form>
      ) : (
        <p className="mt-4">No other device is signed in.</p>
      )}
      {state.status === "error" ? <FormError className="mt-4">{state.error}</FormError> : null}
      {/* Always in the page, so a screen reader hears it when it fills. */}
      <p role="status" className="mt-3 min-h-5 text-sm text-ink-2">
        {done}
      </p>
    </div>
  );
}
