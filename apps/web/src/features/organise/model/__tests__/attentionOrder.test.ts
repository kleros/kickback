import { describe, expect, it } from "vitest";

import { attentionOrder } from "../attentionOrder";

const NOW = 1_800_000_000;
const ev = (name: string, over: Partial<{ phase: number | null; start: number; stakers: number }> = {}) => ({
  name,
  phase: over.phase === undefined ? 0 : over.phase,
  eventStart: over.start ?? NOW + 3 * 3600,
  eventEnd: (over.start ?? NOW + 3 * 3600) + 3600,
  stakerCount: over.stakers ?? 0,
});

describe("attentionOrder", () => {
  it("a live event with deposits stays first among six newer empty events", () => {
    const a = ev("A", { start: NOW + 3 * 3600, stakers: 3 });
    const extras = [1, 2, 3, 4, 5, 6].map((i) => ev(`Extra ${i}`, { start: NOW + 3 * 3600 + i * 60 }));
    // newest created first: the six extras, then A
    const rows = [...extras.slice().reverse(), a];
    const order = attentionOrder(rows, NOW).map((r) => r.name);
    expect(order[0]).toBe("A");
    expect(order.slice(0, 6)).toContain("A");
    expect(order.slice(1)).toEqual(["Extra 1", "Extra 2", "Extra 3", "Extra 4", "Extra 5", "Extra 6"]);
  });

  it("a finished event with the attendance list not posted still ranks above released ones", () => {
    const released = ev("Released", { phase: 2, start: NOW - 10 * 86_400 });
    const toPost = ev("To post", { phase: 0, start: NOW - 2 * 86_400, stakers: 4 });
    const cancelledEmpty = ev("Cancelled", { phase: 3, start: NOW - 86_400 });
    const order = attentionOrder([released, cancelledEmpty, toPost], NOW).map((r) => r.name);
    expect(order).toEqual(["To post", "Released", "Cancelled"]);
  });

  it("events whose reads failed go last", () => {
    const failed = { ...ev("Failed"), phase: null };
    const order = attentionOrder([failed, ev("Upcoming")], NOW).map((r) => r.name);
    expect(order).toEqual(["Upcoming", "Failed"]);
  });
});
