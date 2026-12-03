import { describe, expect, it } from "vitest";
import { forwardedUserAgent, MAX_USER_AGENT_LENGTH } from "./forwardedUserAgent";

describe("forwardedUserAgent", () => {
  it("passes the browser's user agent on, trimmed, so a new session records the device", () => {
    expect(forwardedUserAgent("  Mozilla/5.0 (iPhone) Safari/604.1 ")).toEqual({
      "user-agent": "Mozilla/5.0 (iPhone) Safari/604.1",
    });
  });

  it("adds no header when the request carried none", () => {
    expect(forwardedUserAgent(null)).toEqual({});
    expect(forwardedUserAgent("   ")).toEqual({});
  });

  it("cuts an overlong value rather than sending it whole", () => {
    const sent = forwardedUserAgent("a".repeat(MAX_USER_AGENT_LENGTH + 50))["user-agent"];
    expect(sent).toHaveLength(MAX_USER_AGENT_LENGTH);
  });

  it("drops control characters, which no header may carry", () => {
    expect(forwardedUserAgent("Mozilla/5.0\r\nX-Injected: 1")).toEqual({
      "user-agent": "Mozilla/5.0X-Injected: 1",
    });
  });
});
