import { describe, expect, it } from "vitest";

import type { GuestRow } from "../../operations/read";
import { guestStatus } from "../guestStatus";

const W = "0x00000000000000000000000000000000000000aA" as const;
const challenge = (over: Partial<NonNullable<GuestRow["challenge"]>>): NonNullable<GuestRow["challenge"]> => ({
  state: 2,
  matchEndsAt: 0,
  matcher: W,
  organiser: W,
  deposit: 0n,
  arbitratorDisputeID: 0n,
  localDisputeID: 0n,
  arbitrationPaid: 0n,
  ...over,
});

describe("guestStatus", () => {
  it("tells a ruled Kleros case that is not settled yet from one still with the jurors", () => {
    const row = (c: NonNullable<GuestRow["challenge"]>): GuestRow => ({
      wallet: W,
      status: 1,
      attended: false,
      challenge: c,
    });
    expect(guestStatus(row(challenge({ isRuled: true, ruling: 2 })), 1, false).text).toBe(
      "Kleros ruled they did not come · not settled yet",
    );
    expect(guestStatus(row(challenge({ isRuled: true, ruling: 1 })), 1, false).text).toBe(
      "Kleros ruled they came · not settled yet",
    );
    expect(guestStatus(row(challenge({ isRuled: false })), 1, false).text).toBe("With Kleros");
    // a ruling the contract does not know cannot be settled
    expect(guestStatus(row(challenge({ isRuled: true, ruling: 3 })), 1, false).text).toBe("With Kleros");
  });

  it("says 'paid so far' while a Kleros case still holds a share", () => {
    const row: GuestRow = { wallet: W, status: 1, attended: true };
    expect(guestStatus(row, 2, false, { sharePaid: 10n, payoutShare: 10n, openCases: 1 }).text).toBe(
      "Came · paid so far",
    );
    expect(guestStatus(row, 2, false, { sharePaid: 10n, payoutShare: 10n, openCases: 0 }).text).toBe("Came · paid");
  });

  it("says a challenge was not answered in time once its answer time is over", () => {
    const row: GuestRow = {
      wallet: W,
      status: 1,
      attended: false,
      challenge: challenge({ state: 1, matchEndsAt: 100 }),
    };
    expect(guestStatus(row, 1, false, undefined, 100).text).toBe("Challenged");
    expect(guestStatus(row, 1, false, undefined, 101).text).toBe(
      "Not answered in time · added when payouts are released",
    );
    expect(guestStatus(row, 1, false).text).toBe("Challenged");
  });

  it("says why a settled Kleros case left the guest off the list, before the release too", () => {
    const row = (ruling: number): GuestRow => ({
      wallet: W,
      status: 1,
      attended: false,
      challenge: challenge({ state: 3, ruling }),
    });
    expect(guestStatus(row(2), 1, false).text).toBe("Not on the list (challenge lost at Kleros)");
    expect(guestStatus(row(0), 1, false).text).toBe("Not on the list (Kleros did not rule either way)");
    expect(guestStatus(row(2), 2, false).text).toBe("Did not come (challenge lost at Kleros) · deposit shared");
  });

  it("a guest Kleros refused to rule on is off the list, never 'did not come'", () => {
    const row = (ruling: number): GuestRow => ({
      wallet: W,
      status: 1,
      attended: false,
      challenge: challenge({ state: 3, ruling }),
    });
    expect(guestStatus(row(0), 2, false).text).toBe(
      "Not on the list (Kleros did not rule either way) · deposit shared",
    );
    expect(guestStatus(row(2), 2, false).text).toBe("Did not come (challenge lost at Kleros) · deposit shared");
  });

  it("says when a turned-away or refunded guest's refund was refused and is still claimable", () => {
    const row = (status: number): GuestRow => ({ wallet: W, status, attended: false });
    expect(guestStatus(row(2), 0, false).text).toBe("Turned away");
    expect(guestStatus(row(2), 0, false, undefined, 0, true)).toEqual({
      text: "Turned away · refund claimable",
      tone: "warn",
    });
    expect(guestStatus(row(3), 3, true).text).toBe("Refunded");
    expect(guestStatus(row(3), 3, true, undefined, 0, true).text).toBe("Refund refused · can withdraw");
  });
});
