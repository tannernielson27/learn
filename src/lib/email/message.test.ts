import { describe, expect, it } from "vitest";
import { validateMessage } from "./message";
import { EmailError, type EmailMessage } from "./types";

const MESSAGE: EmailMessage = {
  to: "  Student@Example.com ",
  subject: "Your assignment is due tomorrow",
  text: "Plain body",
  html: "<p>HTML body</p>",
  idempotencyKey: "reminder:assignment-1:student-1",
};

function invalid(message: EmailMessage): EmailError {
  try {
    validateMessage(message);
  } catch (error) {
    expect(error).toBeInstanceOf(EmailError);
    expect((error as EmailError).kind).toBe("invalid");
    expect((error as EmailError).retryable).toBe(false);
    return error as EmailError;
  }
  throw new Error("expected an invalid-message error");
}

describe("validateMessage", () => {
  it("passes the two unsubscribe headers through (#707)", () => {
    const headers = {
      "List-Unsubscribe": "<https://learnursing.app/email/unsubscribe/one-click?t=v1.a.b>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    } as const;
    expect(validateMessage({ ...MESSAGE, headers }).headers).toEqual(headers);
  });

  it("refuses any other header, or one that could split a header (#707)", () => {
    const good = "<https://learnursing.app/email/unsubscribe/one-click?t=v1.a.b>";
    for (const headers of [
      {
        "List-Unsubscribe": "https://no-brackets.example",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      {
        "List-Unsubscribe": "<mailto:x@example.com>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      {
        "List-Unsubscribe": `${good}\r\nBcc: x@example.com`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      { "List-Unsubscribe": good, "List-Unsubscribe-Post": "Other" },
      {
        "List-Unsubscribe": good,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        Bcc: "x@example.com",
      },
    ]) {
      expect(invalid({ ...MESSAGE, headers } as unknown as EmailMessage).message).toContain(
        "headers",
      );
    }
  });

  it("returns a normalised copy and leaves the input alone", () => {
    const input = Object.freeze({ ...MESSAGE });
    expect(validateMessage(input)).toEqual({ ...MESSAGE, to: "student@example.com" });
    expect(input.to).toBe(MESSAGE.to);
  });

  it("keeps a reply-to address, normalised, and adds none when there is none (#665)", () => {
    expect(validateMessage({ ...MESSAGE, replyTo: " Support@LeaRNursing.app " }).replyTo).toBe(
      "support@learnursing.app",
    );
    expect("replyTo" in validateMessage(MESSAGE)).toBe(false);
  });

  it("names the field that is wrong, never its value", () => {
    const error = invalid({ ...MESSAGE, to: "someone at example dot com" });
    expect(error.message).toMatch(/\bto\b/);
    expect(error.message).not.toContain("someone at example");
  });

  it.each([
    ["an empty subject", { subject: "  " }],
    ["a subject with a line break (header injection)", { subject: "Hi\r\nBcc: x@y.co" }],
    ["a subject over 200 characters", { subject: "x".repeat(201) }],
    ["an empty text body", { text: "" }],
    ["an empty html body", { html: "" }],
    ["an empty idempotency key", { idempotencyKey: "" }],
    ["an idempotency key over 256 characters", { idempotencyKey: "k".repeat(257) }],
    ["an idempotency key with a line break", { idempotencyKey: "reminder:a\r\nX-Evil: 1" }],
    ["an idempotency key with a space", { idempotencyKey: "reminder a" }],
    ["an address list instead of one address", { to: "a@b.co, c@d.co" }],
    ["a reply-to that is not one address", { replyTo: "support, a@b.co" }],
  ])("refuses %s", (_name, change) => {
    invalid({ ...MESSAGE, ...change });
  });
});
