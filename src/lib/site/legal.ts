/**
 * Who runs LeaRN and when the terms and the privacy policy last changed (#522, owner facts of
 * 2026-10-29). The owner approved both documents on 2026-11-03; change a document's date with its
 * text. #667 changed the terms' subscription and workspace sentences for the new prices (ADR 0020).
 */
export interface LegalDate {
  /** "3 November 2026", as the page prints it. */
  label: string;
  /** "2026-11-03", for `<time dateTime>`. */
  iso: string;
}

export const TERMS_LAST_UPDATED: LegalDate = { label: "3 December 2026", iso: "2026-12-03" };
export const PRIVACY_LAST_UPDATED: LegalDate = { label: "3 November 2026", iso: "2026-11-03" };

export const OPERATOR_LINE =
  "LeaRN is operated by Tanner Nielson, a sole proprietor doing business as LeaRN, in Utah, USA.";
