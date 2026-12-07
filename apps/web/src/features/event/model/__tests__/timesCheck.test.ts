import { describe, expect, it } from "vitest";

import { START_SLACK_S, timesWarning } from "../timesCheck";

const start = Date.UTC(2026, 11, 3, 18) / 1000;
const event = { phase: 0, eventStart: start, eventEnd: start + 4 * 3600, clock: { offset: 0, zone: "GMT" } };
const before = start - 3600;

describe("times on chain against Luma", () => {
  it("warns when the start on chain is more than a few minutes off Luma's", () => {
    expect(timesWarning(event, start - START_SLACK_S - 60, before)).toEqual([
      "The times on chain do not match Luma.",
      expect.stringMatching(/^The organiser can turn guests away until Thu 3 Dec( 2026)?, 18:00 GMT\.$/),
    ]);
    expect(timesWarning(event, start + 3600, before)?.[0]).toBe("The times on chain do not match Luma.");
  });

  it("says nothing when they match within a few minutes, or Luma's start is unknown", () => {
    expect(timesWarning(event, start, before)).toBeNull();
    expect(timesWarning(event, start + START_SLACK_S, before)).toBeNull();
    expect(timesWarning(event, null, before)).toBeNull();
    expect(timesWarning(event, undefined, before)).toBeNull();
  });

  it("warns when the start on chain equals the end, even without Luma", () => {
    const same = { ...event, eventEnd: start };
    expect(timesWarning(same, undefined, before)).toEqual([
      "On chain, the start and end are the same.",
      expect.stringMatching(/^The organiser can turn guests away until Thu 3 Dec( 2026)?, 18:00 GMT\.$/),
    ]);
    expect(timesWarning(same, start - 3600, before)?.[0]).toBe("The times on chain do not match Luma.");
  });

  it("says nothing once guests can no longer be turned away, or before the chain's time is known", () => {
    const same = { ...event, eventEnd: start };
    expect(timesWarning(same, undefined, start)).toBeNull();
    expect(timesWarning(event, start + 3600, start + 60)).toBeNull();
    expect(timesWarning({ ...same, phase: 3 }, undefined, before)).toBeNull();
    expect(timesWarning(same, undefined, undefined)).toBeNull();
  });
});
