import { parseEther } from "viem";
import { describe, expect, it } from "vitest";

import { heldLabel, shareExample } from "../share";
import { dayText, deadlineText, eventDateText, rangeText, sameClock, visitorText } from "../when";

const IST = { offset: 330, zone: "IST" };
// Wed 4 Nov 2026, 18:00 IST
const START = Date.UTC(2026, 10, 4, 12, 30) / 1000;

describe("shareExample", () => {
  it("splits one in five no-shows over the registered guests, as previewShare rounds", () => {
    const ex = shareExample(parseEther("0.01"), 10);
    expect(ex).toMatchObject({ deposits: 10, attend: 8, noShows: 2, real: true });
    expect(ex.back).toBe(parseEther("0.0125"));
    expect(ex.bonus).toBe(parseEther("0.0025"));
    expect(ex.pool).toBe(parseEther("0.02"));
  });

  it("rounds down like the contract", () => {
    const ex = shareExample(parseEther("0.01"), 7);
    expect(ex.attend).toBe(6);
    expect(ex.back).toBe((parseEther("0.01") * 7n) / 6n);
  });

  it("uses the contract's figure when given", () => {
    expect(shareExample(parseEther("0.01"), 10, 123n).back).toBe(123n);
  });

  it("falls back to ten deposits under two registered", () => {
    expect(shareExample(parseEther("0.01"), 0)).toMatchObject({ deposits: 10, attend: 8, real: false });
    // the illustration never shows more deposits than the event has spots
    const d = parseEther("0.01");
    expect(shareExample(d, 0, undefined, undefined, 0, 0, 0)).toMatchObject({ deposits: 10, attend: 8 });
    expect(shareExample(d, 0, undefined, undefined, 0, 0, 1)).toMatchObject({ deposits: 1, attend: 1, noShows: 0 });
    expect(shareExample(d, 1, undefined, undefined, 0, 0, 1).back).toBe(d);
    expect(shareExample(d, 0, undefined, undefined, 0, 0, 2)).toMatchObject({ deposits: 2, attend: 1, noShows: 1 });
    expect(shareExample(d, 0, undefined, undefined, 0, 0, 5)).toMatchObject({ deposits: 5, attend: 4, noShows: 1 });
  });

  it("uses the posted list once there is one, and never divides by zero", () => {
    expect(shareExample(parseEther("0.01"), 4, undefined, 2)).toMatchObject({
      deposits: 4,
      attend: 2,
      noShows: 2,
      basis: "list",
    });
    expect(shareExample(parseEther("0.01"), 4, 1n, 3).basis).toBe("paid");
    expect(shareExample(parseEther("0.01"), 4, undefined, 0).basis).toBe("estimate");
  });

  it("the list is final once challenges have closed with nothing left open", () => {
    const d = parseEther("0.01");
    // 5 deposits, 4 on the list, window over, nothing waiting or with Kleros
    expect(shareExample(d, 5, undefined, 4, 0, 0, 0, 0, 0, true).basis).toBe("final");
    // window still open
    expect(shareExample(d, 5, undefined, 4, 0, 0, 0, 0, 0, false).basis).toBe("list");
    // a challenger the organiser did not answer in time is still added at the release
    expect(shareExample(d, 5, undefined, 3, 0, 0, 0, 0, 1, true).basis).toBe("list");
    // a case with Kleros or a challenge still waiting
    expect(shareExample(d, 5, undefined, 3, 1, 0, 0, 0, 0, true).basis).toBe("list");
    expect(shareExample(d, 5, undefined, 3, 0, 1, 0, 0, 0, true).basis).toBe("list");
    // after the release, "paid" stays
    expect(shareExample(d, 5, 1n, 4, 0, 0, 0, 0, 0, true).basis).toBe("paid");
  });

  it("a challenge past its answer time counts as one more share, not as waiting or a no-show", () => {
    const d = parseEther("0.01");
    expect(shareExample(d, 4, undefined, 2, 0, 0, 0, 0, 1)).toMatchObject({
      attend: 2,
      lapsed: 1,
      pending: 0,
      noShows: 1,
      back: (d * 4n) / 3n,
    });
  });

  it("after the payout, a guest still with Kleros is neither an attendee nor a no-show", () => {
    const share = (parseEther("0.01") * 4n) / 3n;
    expect(shareExample(parseEther("0.01"), 4, share, 2, 1)).toMatchObject({
      attend: 2,
      noShows: 1,
      held: 1,
      pool: parseEther("0.01"),
    });
    // before the payout an open case already takes a share: the release holds one for it
    expect(shareExample(parseEther("0.01"), 4, undefined, 2, 1)).toMatchObject({ noShows: 1, held: 1 });
  });

  it("counts waiting challenges and open cases as the release will", () => {
    const pool = parseEther("0.01") * 8n;
    // 2 listed, 5 challenges waiting for an answer
    expect(shareExample(parseEther("0.01"), 8, undefined, 2, 0, 5)).toMatchObject({
      attend: 2,
      pending: 5,
      held: 0,
      noShows: 1,
      back: pool / 7n,
    });
    // 3 listed, 3 cases with Kleros, 1 challenge waiting
    expect(shareExample(parseEther("0.01"), 8, undefined, 3, 3, 1)).toMatchObject({
      attend: 3,
      pending: 1,
      held: 3,
      noShows: 1,
      back: pool / 7n,
    });
    // after the windows: 4 listed and 2 cases, the contract's release share
    expect(shareExample(parseEther("0.01"), 8, undefined, 4, 2, 0).back).toBe(pool / 6n);
    // after the release nothing waits
    expect(shareExample(parseEther("0.01"), 8, pool / 6n, 4, 2, 3).pending).toBe(0);
  });
});

describe("dates on the event's clock", () => {
  it("prints the start in the event's zone", () => {
    expect(eventDateText(START, IST)).toBe("Wed 4 Nov 2026, 18:00 IST");
    expect(deadlineText(START, IST, undefined, START)).toBe("Wed 4 Nov, 18:00 IST");
    expect(dayText(START, IST)).toBe("4 Nov");
  });

  it("prints the visitor's own time and knows when it is the same clock", () => {
    expect(visitorText(START, "UTC")).toBe("Wed 4 Nov, 12:30");
    expect(sameClock(START, IST, "UTC")).toBe(false);
    expect(sameClock(START, IST, "Asia/Kolkata")).toBe(true);
  });

  it("falls back to the visitor's zone without an event clock", () => {
    expect(eventDateText(START, null, "UTC")).toMatch(/^Wed 4 Nov 2026, 12:30 (UTC|GMT)$/);
  });

  it("prints a same-day range in a named zone once, as the guest page does", () => {
    const start = Date.UTC(2026, 11, 4, 16) / 1000; // 21:30 in Kolkata
    expect(rangeText(start, start + 2 * 3600, null, "Asia/Kolkata")).toBe("Fri 4 Dec 2026, 21:30 – 23:30 GMT+5:30");
  });

  it("keeps the year on a deadline in another year", () => {
    expect(deadlineText(START, IST, undefined, START - 366 * 86_400)).toBe("Wed 4 Nov 2026, 18:00 IST");
  });

  it("says a time cannot be shown instead of crashing", () => {
    for (const bad of [1e15, Number.NaN])
      for (const text of [eventDateText(bad, IST), dayText(bad, null), visitorText(bad, "UTC")])
        expect(text).toBe("Date not available");
    expect(sameClock(1e15, IST, "UTC")).toBe(true);
  });
});

describe("heldLabel", () => {
  it("names a ruled case as ruled, to settle, not with Kleros", () => {
    expect(heldLabel(0, 0, 1)).toBe("ruled, to settle");
    expect(heldLabel(0, 2, 0)).toBe("with Kleros");
    expect(heldLabel(1, 0, 0)).toBe("waiting for an answer");
    expect(heldLabel(1, 1, 1)).toBe("1 waiting · 1 with Kleros · 1 ruled, to settle");
    expect(heldLabel(0, 1, 1)).toBe("1 with Kleros · 1 ruled, to settle");
  });
});
