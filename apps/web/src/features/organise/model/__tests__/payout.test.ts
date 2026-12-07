import { describe, expect, it } from "vitest";

import { heldShareNote, lostRuledCount, projectedShare, risingCases, shareAfterSettling, unpaidLede } from "../payout";

const fmt = (u: bigint) => `${u} wei`;
const info = { phase: 1, depositAmount: 10n, stakerCount: 8, attendeeCount: 4, openCases: 1, payoutShare: 0n };

describe("projectedShare", () => {
  it("counts open cases and waiting challenges as the release does", () => {
    const challenges = [
      { wallet: "0xA", state: 1 },
      { wallet: "0xB", state: 2 },
      { wallet: "0xC", state: 3 },
    ];
    expect(projectedShare(info, challenges)).toMatchObject({ pool: 80n, shares: 6, share: 80n / 6n });
  });

  it("counts a ticked challenger once", () => {
    const r = projectedShare(info, [{ wallet: "0xA", state: 1 }], ["0xa"]);
    expect(r.shares).toBe(6);
  });

  it("uses the contract's share after the release", () => {
    expect(projectedShare({ ...info, phase: 2, payoutShare: 7n }, []).share).toBe(7n);
  });
});

describe("unpaidLede", () => {
  it("says the rest of a partly paid share, not the full share", () => {
    const text = unpaidLede(
      [
        { owed: 2n, partlyPaid: true },
        { owed: 16n, partlyPaid: false },
      ],
      5,
      16n,
      fmt,
    );
    expect(text).toContain("2 of 5 attendees still have money to claim");
    expect(text).toContain("1 is owed the rest of their share (2 wei, after");
    expect(text).toContain("1 is owed the full 16 wei");
    expect(text).not.toContain("not been paid yet");
  });

  it("collapses equal amounts", () => {
    const text = unpaidLede(
      [
        { owed: 2n, partlyPaid: true },
        { owed: 2n, partlyPaid: true },
      ],
      2,
      16n,
      fmt,
    );
    expect(text).toContain("Each is owed 2 wei");
  });

  it("keeps the plain wording when nobody is partly paid", () => {
    expect(unpaidLede([{ owed: 16n, partlyPaid: false }], 4, 16n, fmt)).toMatch(
      /^1 of 4 attendees has not been paid yet/,
    );
    expect(unpaidLede([], 4, 16n, fmt)).toBe("Each attendee's share is 16 wei. Every attendee has been paid.");
    expect(unpaidLede([], 4, 16n, fmt, 1)).toContain("All shares have been sent except one, whose wallet refuses");
    expect(unpaidLede([], 4, 16n, fmt, 2)).toContain("All shares have been sent except 2, whose wallets refuse");
    // a Kleros case still holds a share: paid so far, not done
    expect(unpaidLede([], 4, 16n, fmt, 0, 1)).toBe(
      "Each attendee's share is 16 wei so far. Every attendee has been paid so far; a share is held for the open Kleros case and is split among the attendees unless Kleros rules that guest came.",
    );
    expect(unpaidLede([], 4, 16n, fmt, 0, 2)).toContain("each of the 2 open Kleros cases");
  });

  it("says each fact once for a refused payment and a ruled case waiting to be settled", () => {
    expect(unpaidLede([], 4, 16n, fmt, 1, 1, 0, 0, 1)).toBe(
      "Each attendee's share is 16 wei so far. All shares have been sent except one, whose wallet refuses the payment: it is kept for that guest, who can send it to another address on the guest page. Also, a share is held for the ruled Kleros case until someone settles it; then it is split among the attendees.",
    );
    expect(unpaidLede([], 4, 16n, fmt, 0, 2, 0, 0, 1)).toContain(
      "a share is held for the ruled Kleros case until someone settles it; then it is split among the attendees, and a share is held for the other open Kleros case",
    );
  });
});

describe("unpaidLede: how many held shares were split", () => {
  const mixed = [
    { owed: 2n, partlyPaid: true },
    { owed: 16n, partlyPaid: false },
  ];
  const same = [
    { owed: 2n, partlyPaid: true },
    { owed: 2n, partlyPaid: true },
  ];
  it("says the number of cases when several held shares were split", () => {
    expect(unpaidLede(mixed, 5, 16n, fmt, 0, 0, 2)).toContain("after the shares held for 2 Kleros cases were split");
    expect(unpaidLede(same, 2, 16n, fmt, 0, 0, 2)).toContain(
      "still have money to claim, after the shares held for 2 Kleros cases were split.",
    );
    expect(unpaidLede(mixed, 5, 16n, fmt, 0, 0, 1)).toContain("after the share held for a Kleros case was split");
  });
  it("uses wording without a number while the count is unknown", () => {
    expect(unpaidLede(mixed, 5, 16n, fmt)).toContain("after a Kleros case's held share was split");
  });
});

describe("shareAfterSettling", () => {
  it("raises the share one settle at a time, as the contract does", () => {
    // 3 attendees, 1 open case ruled against its guest: 0.015 + 0.015 / 3 = 0.02
    expect(shareAfterSettling(15n, 3, 1, 1)).toBe(20n);
    // two lost cases: first split over 3 + 1, then over 3
    expect(shareAfterSettling(120n, 3, 2, 2)).toBe(120n + 30n + 50n);
    expect(shareAfterSettling(15n, 3, 1, 0)).toBe(15n);
  });

  it("counts only ruled cases that went against the guest or had no ruling", () => {
    expect(
      lostRuledCount([
        { state: 2, isRuled: true, ruling: 2 },
        { state: 2, isRuled: true, ruling: 0 },
        { state: 2, isRuled: true, ruling: 1 },
        { state: 2, isRuled: false, ruling: 2 },
        { state: 3, isRuled: true, ruling: 2 },
      ]),
    ).toBe(2);
  });
});

describe("unpaidLede: cases that can still raise the share", () => {
  it("says so far while a case is open and unpaid attendees remain", () => {
    expect(unpaidLede([{ owed: 16n, partlyPaid: false }], 1, 16n, fmt, 0, 2)).toBe(
      "Each attendee can claim 16 wei so far on the guest page. You can also send every attendee their share now (you pay the network fee).",
    );
    expect(unpaidLede([{ owed: 16n, partlyPaid: false }], 4, 16n, fmt, 0, 1)).toContain("They can claim 16 wei so far");
    expect(unpaidLede([{ owed: 16n, partlyPaid: false }], 1, 16n, fmt, 0, 0)).not.toContain("so far");
  });
  it("calls the share final when the only open case was ruled came", () => {
    expect(unpaidLede([], 4, 16n, fmt, 0, 1, 0, 1)).toBe(
      "Each attendee's share is 16 wei. Every attendee has been paid. A share is held for the guest Kleros ruled came until their case is settled; then it goes to them.",
    );
    expect(unpaidLede([{ owed: 16n, partlyPaid: false }], 1, 16n, fmt, 0, 1, 0, 1)).not.toContain("so far");
  });
  it("still says so far with one case ruled came and one still open", () => {
    const text = unpaidLede([], 4, 16n, fmt, 0, 2, 0, 1);
    expect(text).toContain("16 wei so far");
    expect(text).toContain("a share is held for the other open Kleros case");
    expect(text).toContain("the guest Kleros ruled came");
  });
  it("counts only final came rulings", () => {
    expect(
      risingCases(2, [
        { state: 2, isRuled: true, ruling: 1 },
        { state: 2, isRuled: true, ruling: 2 },
      ]),
    ).toBe(1);
    expect(risingCases(1, [{ state: 2, isRuled: false, ruling: 1 }])).toBe(1);
    expect(risingCases(1, [{ state: 2, isRuled: true, ruling: 1 }])).toBe(0);
  });
});

describe("heldShareNote", () => {
  it("a case ruled 0 and not settled rises once settled; nobody loses", () => {
    const note = heldShareNote(1, [{ state: 2, isRuled: true, ruling: 0 }]);
    expect(note).toBe(
      ". A share is still held for 1 Kleros case already ruled, so this rises once that ruling is settled",
    );
    expect(note).not.toContain("loses");
  });
  it("a case still with the jurors rises if that guest loses", () => {
    expect(heldShareNote(1, [{ state: 2, isRuled: false }])).toBe(
      ". A share is still held for 1 Kleros case still being decided, so this rises if that guest loses",
    );
  });
  it("names each kind once", () => {
    const note = heldShareNote(3, [
      { state: 2, isRuled: false },
      { state: 2, isRuled: true, ruling: 2 },
      { state: 2, isRuled: true, ruling: 1 },
    ]);
    expect(note).toContain("1 Kleros case still being decided");
    expect(note).toContain("1 Kleros case already ruled");
    expect(note).toContain("1 guest Kleros ruled came");
  });
});
