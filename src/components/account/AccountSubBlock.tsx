import type { ReactNode } from "react";

export interface AccountSubBlockProps {
  /** The sub-block's anchor, when another screen links straight to it. */
  id?: string;
  /** Its h3: "Password", "Devices", "Export your data". */
  title: string;
  children: ReactNode;
}

/**
 * One part of an account section (#702): an h3 and its body. Sign-in and security holds Password
 * now and Devices and Google later; Your data will hold export and delete. Sub-blocks after the
 * first open under a hairline, so a section of several reads as one list.
 */
export function AccountSubBlock({ id, title, children }: AccountSubBlockProps) {
  return (
    <div
      id={id}
      className="scroll-mt-8 border-line not-first:mt-6 not-first:border-t not-first:pt-6"
    >
      <h3 className="mb-2 font-medium text-ink-1">{title}</h3>
      <div className="text-ink-2">{children}</div>
    </div>
  );
}
