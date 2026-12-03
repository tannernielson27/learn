"use client";

import { useActionState } from "react";
import { FormError } from "@/components/auth/FormError";
import { Button } from "@/components/ui/Button";
import type { ConnectedAccountsState } from "@/app/auth/google/actions";

type Action = (state: ConnectedAccountsState) => Promise<ConnectedAccountsState>;

export interface ConnectedAccountsProps {
  connected: boolean;
  /** An email and password identity remains, so Google can go. */
  canDisconnect: boolean;
  connectAction: Action;
  disconnectAction: Action;
}

const IDLE: ConnectedAccountsState = { status: "idle" };

/**
 * The Connected accounts sub-block of Sign-in and security (#710): Google, connected or not.
 * Connect goes to Google and back; Disconnect is offered only while a password still signs the
 * account in. Both Server Functions check all of that again.
 */
export function ConnectedAccounts({
  connected,
  canDisconnect,
  connectAction,
  disconnectAction,
}: ConnectedAccountsProps) {
  const [connectState, connect, connecting] = useActionState(connectAction, IDLE);
  const [disconnectState, disconnect, disconnecting] = useActionState(disconnectAction, IDLE);
  const error =
    connectState.status === "error"
      ? connectState.error
      : disconnectState.status === "error"
        ? disconnectState.error
        : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p>
          <span className="font-medium text-ink-1">Google</span>{" "}
          <span>{connected ? "Connected" : "Not connected"}</span>
        </p>
        {!connected ? (
          <form action={connect}>
            <Button type="submit" variant="secondary" size="sm" busy={connecting}>
              Connect Google
            </Button>
          </form>
        ) : canDisconnect ? (
          <form action={disconnect}>
            <Button type="submit" variant="secondary" size="sm" busy={disconnecting}>
              Disconnect Google
            </Button>
          </form>
        ) : null}
      </div>
      {connected && !canDisconnect ? (
        <p className="text-sm">
          Google is the only way into this account, so it stays connected. Choose a password to be
          able to disconnect it.
        </p>
      ) : null}
      {disconnectState.status === "done" && !connected ? (
        <p role="status" className="text-sm">
          Google is disconnected.
        </p>
      ) : null}
      {error ? <FormError>{error}</FormError> : null}
    </div>
  );
}
