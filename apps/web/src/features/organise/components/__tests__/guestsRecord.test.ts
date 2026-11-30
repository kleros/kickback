import { describe, expect, it, vi } from "vitest";

import type { WalletRecord } from "../../model/record";

vi.mock("../../hooks/useOrganiserEvent", () => ({ useOrganiserEvent: () => ({}) }));

const { recordFileName, txLinks } = await import("../GuestsView");

const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as `0x${string}`;

describe("txLinks", () => {
  it("lists a guest's transactions in the order they happened", () => {
    const rec = {
      deposit: { tx: tx(1), block: 1n, amount: 1n },
      added: { tx: tx(2), block: 5n, how: "closed" },
      payments: [{ tx: tx(3), block: 9n, amount: 1n, to: "0x0", eth: true, kind: "payout" }],
      klerosFees: [],
      failed: [],
    } as unknown as WalletRecord;
    expect(txLinks(rec).map((l) => l.label)).toEqual(["Deposit", "Listed", "Payout"]);
  });

  it("puts challenge money paid back at the release before a payout sent later", () => {
    const rec = {
      deposit: { tx: tx(1), block: 1n, amount: 1n },
      challenge: { tx: tx(2), block: 6n, fee: 1n, answer: { kind: "unanswered", tx: tx(4), block: 8n } },
      payments: [
        { tx: tx(5), block: 12n, amount: 1n, to: "0x0", eth: true, kind: "payout" },
        { tx: tx(4), block: 8n, amount: 1n, to: "0x0", eth: true, kind: "challenge" },
      ],
      klerosFees: [],
      failed: [],
    } as unknown as WalletRecord;
    expect(txLinks(rec).map((l) => l.label)).toEqual([
      "Deposit",
      "Challenge",
      "Accepted (no answer in time)",
      "Challenge money back",
      "Payout",
    ]);
  });
});

describe("txLinks: a payment to another address", () => {
  it("names the address a refund or payout went to when it is not the guest's wallet", () => {
    const guest = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
    const other = "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f";
    const rec = {
      deposit: { tx: tx(1), block: 1n, amount: 1n },
      payments: [
        { tx: tx(2), block: 5n, amount: 1n, to: other, eth: true, kind: "refund" },
        {
          tx: tx(3),
          block: 6n,
          amount: 1n,
          to: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
          eth: true,
          kind: "payout",
        },
      ],
      klerosFees: [],
      failed: [],
    } as unknown as WalletRecord;
    const links = txLinks(rec, guest);
    expect(links.map((l) => l.label)).toEqual(["Deposit", "Refund to 0x2361…1E8f", "Payout"]);
    expect(links[1]?.title).toBe(other);
    expect(links[2]?.title).toBeUndefined();
  });
});

describe("txLinks: every step is linked", () => {
  it("links a refused turn-away refund, and a guest who joined the list themselves", () => {
    const turned = {
      deposit: { tx: tx(1), block: 1n, amount: 1n },
      rejected: { tx: tx(2), block: 2n },
      payments: [],
      failed: [{ tx: tx(2), block: 2n, amount: 1n, eth: true, kind: "refund" }],
      klerosFees: [],
    } as unknown as WalletRecord;
    expect(txLinks(turned).map((l) => l.label)).toEqual(["Deposit", "Refund refused"]);
    const joined = {
      deposit: { tx: tx(1), block: 1n, amount: 1n },
      challenge: { tx: tx(2), block: 6n, fee: 1n, answer: { kind: "joined", tx: tx(4), block: 8n } },
      payments: [],
      klerosFees: [],
      failed: [],
    } as unknown as WalletRecord;
    expect(txLinks(joined).map((l) => l.label)).toEqual([
      "Deposit",
      "Challenge",
      "Joined the list (no answer in time)",
    ]);
  });
  it("links the transaction that recorded a Kleros ruling, before the settlement", () => {
    const rec = {
      deposit: { tx: tx(1), block: 1n, amount: 1n },
      challenge: {
        tx: tx(2),
        block: 3n,
        fee: 1n,
        answer: { kind: "kleros", caseId: 1004n, tx: tx(4), block: 4n },
        ruled: { tx: tx(6), block: 6n, ruling: 1 },
        resolved: { tx: tx(7), block: 7n, attended: true, ruling: 1 },
      },
      payments: [],
      klerosFees: [],
      failed: [],
    } as unknown as WalletRecord;
    expect(txLinks(rec).map((l) => l.label)).toEqual([
      "Deposit",
      "Challenge",
      "Sent to Kleros (case 1004)",
      "Ruling recorded",
      "Settled",
    ]);
  });
});

describe("recordFileName", () => {
  it("keeps the event name readable in any script", () => {
    expect(recordFileName("R5S2 Récord Night")).toBe("R5S2-Récord-Night-record.csv");
    expect(recordFileName("東京ナイト")).toBe("東京ナイト-record.csv");
    expect(recordFileName("ไนท์ปาร์ตี้")).toBe("ไนท์ปาร์ตี้-record.csv");
    expect(recordFileName("!!! Party")).toBe("Party-record.csv");
    expect(recordFileName("!!!")).toBe("event-record.csv");
  });
});
