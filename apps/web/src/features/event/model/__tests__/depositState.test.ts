import { encodeFunctionData, erc20Abi, parseEther } from "viem";
import { describe, expect, it } from "vitest";

import { depositState, exactUnitsText, type DepositInput } from "../depositState";
import { baseInput, FIXTURE, galleryInput } from "../fixtures";

describe("depositState", () => {
  it("does not offer a deposit while the wallet's booking is still unknown", () => {
    const view = depositState({ ...galleryInput("ready"), guestUnknown: true });
    expect(view.key).toBe("checking");
    expect(view.action).toBe("none");
  });

  it("offers the deposit once the booking is known", () => {
    expect(depositState({ ...galleryInput("ready"), guestUnknown: false }).action).toBe("deposit");
  });

  it("an unknown booking does not matter to a visitor without a wallet", () => {
    const b = baseInput();
    const visitor = { ...b, wallet: { ...b.wallet, status: "disconnected" as const, address: undefined } };
    expect(depositState({ ...visitor, guestUnknown: true }).key).not.toBe("checking");
  });

  it("a visitor without a wallet is asked for the wallet they deposited with once there is money to take", () => {
    const b = baseInput();
    const visitor = { ...b, wallet: { ...b.wallet, status: "disconnected" as const, address: undefined } };
    const lines = (phase: number) =>
      depositState({ ...visitor, phase, chainNow: b.eventEnd + 1 }).lines.map((l) => l.text);
    expect(lines(2)).toEqual(["Payouts have been released.", "Connect the wallet you deposited with to claim."]);
    expect(lines(3)).toContain("Connect the wallet you deposited with to withdraw.");
    expect(depositState({ ...visitor, phase: 2, chainNow: b.eventEnd + 1 }).action).toBe("connect");
  });

  it("a guest whose case is still with Kleros after the list is final sees the case, not a lost deposit", () => {
    const d = galleryInput("disputed");
    const view = depositState({ ...d, phase: 2 });
    expect(view.key).toBe("disputed");
    // evidence goes to the Dispute Resolver's case page
    expect(JSON.stringify(view)).toContain("resolve.kleros.io/cases/");
    expect(JSON.stringify(view)).not.toContain("went to the guests");
  });

  it("falls back to the court's case page when there is no resolver link", () => {
    const d = galleryInput("disputed");
    const view = depositState({
      ...d,
      evidenceUrl: undefined,
      caseUrl: (id) => `https://court.kleros.io/cases/${id}`,
    });
    expect(JSON.stringify(view)).toContain("court.kleros.io/cases/1712");
  });

  it("asks a visitor without a wallet to connect on the closed and full cards", () => {
    expect(depositState(galleryInput("closed")).action).toBe("connect");
    expect(depositState(galleryInput("full-visitor")).action).toBe("connect");
  });

  it("says the wallet list did not load, never 'no wallet found', when a Connect press opened nothing", () => {
    for (const key of ["rest", "nowallet", "closed"] as const) {
      const b = galleryInput(key);
      const view = depositState({ ...b, wallet: { ...b.wallet, pickerFailed: true } });
      expect(view.action).toBe("connect");
      expect(view.lines).toEqual([{ text: "Could not open the wallet list. Try again.", tone: "err" }]);
      expect(JSON.stringify(view)).not.toContain("No wallet found");
    }
  });

  it("keeps checking, rather than showing the closed card, while a wallet's booking is unknown after the end", () => {
    const b = baseInput();
    const view = depositState({ ...b, chainNow: b.eventEnd + 60, guestUnknown: true });
    expect(view.key).toBe("checking");
    expect(view.action).toBe("none");
  });

  it("tells a wallet failure apart from the guest's own cancel", () => {
    const b = galleryInput("ready");
    const notice = (errorMessage: string) =>
      depositState({ ...b, send: { account: b.wallet.address, status: "error", errorKind: "wallet", errorMessage } })
        .lines[0]!.text;
    expect(notice("Cancelled in your wallet. Nothing was sent.")).toBe("Cancelled in your wallet. Nothing was sent.");
    expect(notice("This wallet does not have enough ETH for this (amount plus network fee).")).toBe(
      "Not enough ETH. Nothing was sent.",
    );
    expect(notice("Internal JSON-RPC error.")).toBe("Your wallet hit an error. Nothing was sent.");
  });

  it("keeps the short line for a refused account switch on the card", () => {
    const b = galleryInput("ready");
    const view = depositState({
      ...b,
      send: { account: b.wallet.address, status: "error", errorKind: "account-changed", errorMessage: "long" },
    });
    expect(view.lines[0]!.text).toBe("Wallet switched accounts. Try again.");
  });

  it("lets an attendee release payouts once nothing blocks them, and waits while a challenge does", () => {
    const view = depositState(galleryInput("release"));
    expect(view.key).toBe("release");
    expect(view.action).toBe("release");
    const blocked = depositState({ ...galleryInput("release"), release: { expired: [], blocked: true } });
    expect(blocked.action).toBe("none");
    expect(blocked.button).toBe("Waiting for payouts");
  });

  it("offers to settle a case Kleros has ruled on, also when it ruled against the guest", () => {
    const won = depositState(galleryInput("ruled"));
    expect(won.action).toBe("resolve");
    expect(won.button).toBe("Join the list");
    const g = galleryInput("ruled");
    const lost = depositState({ ...g, guest: { ...g.guest!, challenge: { ...g.guest!.challenge, ruling: 2 } } });
    // anyone can settle it, but it pays the guest nothing: an inline option, never the main button, and the status
    // says the deposit and the fee are lost
    expect(lost.action).toBe("none");
    expect(lost.status).toBe(true);
    expect(lost.button).toBe("Deposit and fee not returned");
    // the deposit at stake, never a big "0 ETH"
    expect(lost.amount).toBe(exactUnitsText(g.amount, g.asset.decimals));
    expect(lost.unit).toBe(g.asset.symbol);
    expect(lost.lines).toHaveLength(2);
    expect(lost.lines[1]!.text).toBe("Anyone can settle the case.");
    expect(lost.lines[1]!.action).toEqual({ label: "Settle it", id: "resolve" });
    expect(lost.lines.map((l) => l.text).join(" ")).not.toContain("organiser still has to");
    const unruled = depositState({
      ...g,
      guest: { ...g.guest!, challenge: { ...g.guest!.challenge, isRuled: false } },
    });
    expect(unruled.label).toBe("With Kleros");
  });

  it("says how much of the Kleros fee comes back when the Kleros cost changed before the match", () => {
    const g = galleryInput("ruled");
    const at = (arbitrationPaid: bigint, phase = g.phase) =>
      depositState({
        ...g,
        phase,
        guest: {
          ...g.guest!,
          challenge: { ...g.guest!.challenge, ruling: 1, deposit: parseEther("0.015"), arbitrationPaid },
        },
      });
    // the cost rose: only part of the fee comes back
    const partial = at(parseEther("0.0225"));
    expect(partial.amount).toBe("0.0075");
    expect(partial.foot).toBe("0.0075 of your 0.015 ETH fee comes back.");
    expect(at(parseEther("0.015")).foot).toBe("Your Kleros fee comes back.");
    expect(at(parseEther("0.01")).foot).toBe("Your Kleros fee comes back.");
    expect(at(parseEther("0.015"), 1).lines[1]!.text).toBe("Join the list to settle it and share the payouts.");
    expect(at(parseEther("0.015"), 2).lines[1]!.text).toBe("Join the list, then claim your share here.");
  });

  it("shows the money a ruled case pays back, and short one-line errors for the money actions", () => {
    const g = galleryInput("ruled");
    const c = { ...g.guest!.challenge, deposit: parseEther("0.03"), arbitrationPaid: parseEther("0.03") };
    expect(depositState({ ...g, guest: { ...g.guest!, challenge: c } }).amount).toBe("0.03");
    const refused = depositState({ ...g, guest: { ...g.guest!, challenge: { ...c, ruling: 0 } } });
    expect(refused.amount).toBe("0.015");
    expect(refused.lines[1]!.text).toBe("Settle the ruling to end the challenge.");
    const busy = depositState({
      ...g,
      moneySend: { account: g.wallet.address, action: "resolve", status: "error", errorKind: "busy", error: "long" },
    });
    expect(busy.lines[0]!.text).toBe("Wait for the other action to finish.");
  });

  it("says when the network switch is open in the wallet or was declined, on one line", () => {
    const g = galleryInput("ready");
    const off = { ...g.wallet, chainId: 10 };
    const open = depositState({ ...g, wallet: { ...off, switching: true } });
    expect(open.button).toBe("Confirm in your wallet");
    expect(open.glyph).toBe("ring");
    const declined = depositState({ ...g, wallet: { ...off, switchFailed: "declined" } });
    expect(declined.lines.map((l) => l.text)).toEqual([
      "You declined the switch. Try again.",
      "This event is on Ethereum.",
    ]);
  });

  it("says a signed claim is confirming instead of asking to confirm again", () => {
    const b = galleryInput("claim");
    const moneySend = { account: b.wallet.address, action: "claim" as const, status: "pending" as const };
    expect(depositState({ ...b, moneySend }).button).toBe("Confirm in your wallet");
    const signed = depositState({ ...b, moneySend: { ...moneySend, hash: `0x${"1".repeat(64)}` as const } });
    expect(signed.button).toBe("Confirming");
    expect(signed.lines[0]!.text).toBe("Confirming on Ethereum.");
  });

  it("counts the network fee before offering a challenge", () => {
    const c = galleryInput("challenge");
    const view = depositState({ ...c, balance: c.challengeDeposit, challengeFee: 10n ** 14n });
    expect(view.button).toBe("Not enough ETH");
    expect(view.disabled).toBe(true);
  });

  it("does not date a deposit with today while its block time loads", () => {
    const b = galleryInput("ready");
    const view = depositState({
      ...b,
      guest: {
        status: 1,
        attended: false,
        claimable: 0n,
        claimableEth: 0n,
        sharePaid: 0n,
        challenge: { state: 0, matchEndsAt: 0, arbitratorDisputeID: 0n },
      },
      history: { txHash: `0x${"2".repeat(64)}` },
    });
    expect(view.receipt?.when).toBeUndefined();
  });
});

describe("challenge window while the chain's time loads", () => {
  it("never says the window has closed before the time is known", () => {
    const input = { ...galleryInput("challenge"), chainNow: undefined };
    const view = depositState(input);
    expect(view.key).toBe("checking");
    expect(view.key).not.toBe("not-attended");
  });

  it("offers the challenge once the time is known", () => {
    expect(depositState(galleryInput("challenge")).key).toBe("challenge");
  });

  it("shows a turned-away guest the refund transaction, and keeps the card's two lines", () => {
    const view = depositState(galleryInput("refunded"));
    expect(view.key).toBe("refunded");
    expect(view.lines).toHaveLength(2);
    // both money movements: the deposit, then the refund
    expect(view.lines[1]?.link?.label).toBe("Deposit");
    expect(view.lines[1]?.link2?.label).toBe("Refund");
    expect(view.foot).toBe("This wallet cannot deposit again.");
    // without the deposit's transaction, the refund link alone
    const noDeposit = depositState({ ...galleryInput("refunded"), history: { paidTx: FIXTURE.tx } });
    expect(noDeposit.lines[1]?.link?.label).toBe("Refund transaction");
  });

  it("gives a wallet with no deposit the reason deposits are closed, first", () => {
    const b = baseInput();
    const cancelled = depositState({
      ...b,
      phase: 3,
      guest: { ...galleryInput("claim").guest!, status: 0, claimable: 0n },
    });
    expect(cancelled.lines[0]?.text).toBe("The event was cancelled.");
    expect(cancelled.lines[1]?.text).toContain("No deposit from");
    const ended = depositState({
      ...b,
      chainNow: b.eventEnd + 60,
      guest: { ...galleryInput("claim").guest!, status: 0, claimable: 0n },
    });
    expect(ended.lines[0]?.text).toBe("The event has ended.");
  });

  it("shows the deposit link as soon as the browser's deposit record is mined, before the logs catch up", () => {
    const b = baseInput();
    const guest = { ...galleryInput("claim").guest!, status: 1, attended: false, claimable: 0n, phase: 0 };
    const view = depositState({
      ...b,
      guest,
      history: {},
      sent: { data: "0xd0e30db0", value: b.amount.toString(), outcome: "mined", hash: FIXTURE.tx, at: FIXTURE.nowMs },
    });
    expect(view.button).toBe("Copy deposit link");
    expect(view.receipt?.tx).toBe(FIXTURE.tx);
  });

  it("keeps the deposit date from the browser's mined record while the block time is read again", () => {
    const b = baseInput();
    const guest = { ...galleryInput("claim").guest!, status: 1, attended: false, claimable: 0n, phase: 0 };
    const sent = {
      data: "0xd0e30db0",
      value: b.amount.toString(),
      outcome: "mined" as const,
      hash: FIXTURE.tx,
      at: FIXTURE.nowMs,
    };
    const loading = depositState({ ...b, guest, history: { txHash: FIXTURE.tx, at: undefined }, sent });
    const known = depositState({ ...b, guest, history: {}, sent });
    expect(loading.key).toBe("already");
    expect(loading.receipt?.when).toBeDefined();
    expect(loading.receipt?.when).toBe(known.receipt?.when);
    // another transaction's record does not lend its date
    const other = depositState({
      ...b,
      guest,
      history: { txHash: FIXTURE.tx, at: undefined },
      sent: { ...sent, hash: `0x${"ab".repeat(32)}` },
    });
    expect(other.receipt?.when).toBeUndefined();
  });

  it("keeps the ≈ on a share that does not divide evenly", () => {
    const b = galleryInput("claim");
    const view = depositState({ ...b, guest: { ...b.guest!, claimable: 16666666666666666n } });
    expect(view.amount).toBe("≈0.016667");
  });

  it("says 'Joining the list' while an unanswered challenge's join is confirming", () => {
    const b = galleryInput("resolve");
    const pending = (joins: boolean) =>
      depositState({
        ...b,
        moneySend: { account: b.wallet.address, action: "resolve", status: "pending", joins },
      }).label;
    expect(pending(true)).toBe("Joining the list");
    expect(pending(false)).toBe("Settling the ruling");
  });

  it("during Kleros's appeal window, says how the jurors ruled and until when it can be appealed", () => {
    const d = galleryInput("disputed");
    const now = d.chainNow!;
    const appeal = (ruling: number, loserEnd: number, end: number) =>
      depositState({
        ...d,
        guest: {
          ...d.guest!,
          challenge: {
            ...d.guest!.challenge,
            appeal: { ruling, start: now - 60, end, loserEnd, costAttended: 10n ** 16n, costAbsent: 2n * 10n ** 16n },
          },
        },
      });
    const lost = appeal(2, now + 600, now + 1200);
    expect(lost.lines[0]?.text).toBe("Kleros jurors ruled you did not come.");
    expect(lost.lines[1]?.text).toContain("Appeal by");
    expect(lost.button).toBe("Appeal period");
    const won = appeal(1, now + 600, now + 1200);
    expect(won.lines[0]?.text).toBe("Kleros jurors ruled you came.");
    expect(won.lines[1]?.text).toContain("The organiser can appeal until");
    const over = appeal(1, now - 600, now - 60);
    expect(over.lines[1]?.text).toBe("Appeals have closed. The ruling becomes final soon.");
    expect(over.button).toBe("Waiting for the final ruling");
    // the guest lost and their half of the window is over: the line and the foot agree
    const late = appeal(2, now - 60, now + 600);
    expect(late.lines[1]?.text).toMatch(/^Your time to appeal has ended\. Final after /);
    expect(late.button).toBe("Waiting for the final ruling");
  });

  it("after the end, a deposit with a known transaction waits for the list instead of offering the Luma link", () => {
    const b = baseInput();
    const guest = { ...galleryInput("claim").guest!, status: 1, attended: false, claimable: 0n, phase: 0 };
    const view = depositState({
      ...b,
      phase: 0,
      chainNow: b.eventEnd + 60,
      guest,
      history: {},
      sent: { data: "0xd0e30db0", value: b.amount.toString(), outcome: "mined", hash: FIXTURE.tx, at: FIXTURE.nowMs },
    });
    expect(view.action).toBe("none");
    expect(view.button).toBe("Waiting for the list");
    expect(view.receipt).toBeDefined();
  });
});

describe("depositState: round 2 fixes", () => {
  const guest = (over: Record<string, unknown> = {}) => ({
    status: 1,
    attended: false,
    claimable: 0n,
    claimableEth: 0n,
    sharePaid: 0n,
    challenge: { state: 0, matchEndsAt: 0, arbitratorDisputeID: 0n },
    ...over,
  });
  const text = (v: ReturnType<typeof depositState>) => v.lines.map((l) => `${l.text} ${l.link?.label ?? ""}`).join(" ");

  it("the organiser's own wallet with no deposit is told it is their event, with no deposit button", () => {
    const view = depositState({
      ...baseInput(),
      organiser: true,
      organiserHref: "/organise/0xabc",
      guest: guest({ status: 0 }),
    });
    expect(view.key).toBe("organiser");
    expect(view.action).toBe("none");
    expect(view.foot).toBeNull();
    expect(view.lines[0]?.text).toBe("You organise this event. Guests deposit here.");
    expect(view.lines[1]?.link?.href).toBe("/organise/0xabc");
    // after the end too: no "No deposit from 0x…"
    const after = depositState({ ...baseInput(), organiser: true, chainNow: baseInput().eventEnd + 60 });
    expect(after.key).toBe("organiser");
  });

  it("the organiser's card follows the event's step", () => {
    const b = baseInput();
    const end = b.eventEnd;
    const line = (over: Partial<DepositInput>) =>
      depositState({ ...b, organiser: true, stakerCount: 3, claimDeadline: end + 7 * 86_400, ...over }).lines[0]?.text;
    expect(line({ chainNow: end + 60 })).toBe("Deposits are closed. Confirm who came on the organiser page.");
    expect(line({ chainNow: end + 60, attendeeCount: 2 })).toBe(
      "Deposits are closed. Close the list on the organiser page.",
    );
    expect(line({ chainNow: end + 60, stakerCount: 0 })).toBe(
      "No guest had a deposit when the event ended, so there is nothing to confirm.",
    );
    expect(line({ chainNow: end + 8 * 86_400 })).toBe(
      "Attendance was not confirmed in time. Guests can withdraw their full deposits.",
    );
    const listed = { phase: 1, challengeEndsAt: end + 86_400, chainNow: end + 3600 };
    expect(line({ ...listed, waitingChallenges: 1 })).toBe(
      "A challenge is waiting for your answer on the organiser page.",
    );
    expect(line({ ...listed, timeText: () => "Wed 4 Nov, 18:00" })).toBe("Challenges are open until Wed 4 Nov, 18:00.");
    const after = { ...listed, chainNow: end + 2 * 86_400 };
    expect(line({ ...after, release: { expired: [], blocked: true } })).toBe(
      "A challenge is still waiting for your answer on the organiser page.",
    );
    expect(line({ ...after, release: { expired: [], blocked: false } })).toBe(
      "Challenges have closed. Release payouts on the organiser page.",
    );
    expect(line({ phase: 2, chainNow: end + 3 * 86_400 })).toBe(
      "Payouts have been released. Track them on the organiser page.",
    );
    expect(line({ phase: 2, chainNow: end + 3 * 86_400, allPaid: true })).toBe(
      "Payouts have been released and every attendee has been paid.",
    );
    expect(line({ phase: 3 })).toBe("You cancelled this event. Guests can withdraw their full deposits.");
    // no deposit left (all refunded, or none made): nothing promised
    expect(line({ phase: 3, stakerCount: 0, depositsMade: 2 })).toBe(
      "You cancelled this event. No guest has a deposit left to withdraw.",
    );
    expect(line({ chainNow: end + 8 * 86_400, stakerCount: 0, depositsMade: 2 })).toBe(
      "Attendance was not confirmed in time. No guest has a deposit left to withdraw.",
    );
    // never any deposit: nothing was "left"
    expect(line({ phase: 3, stakerCount: 0, depositsMade: 0 })).toBe(
      "You cancelled this event. No guest had deposited, so there is nothing to return.",
    );
    expect(line({ chainNow: end + 8 * 86_400, stakerCount: 0, depositsMade: 0 })).toBe(
      "Attendance was not confirmed in time. No guest had deposited, so there is nothing to return.",
    );
    // the deposit logs still loading: true either way
    expect(line({ phase: 3, stakerCount: 0 })).toBe("You cancelled this event. No guest has a deposit to withdraw.");
    // the count of challenges waiting for the organiser's answer
    expect(line({ ...listed, waitingChallenges: 4 })).toBe(
      "4 challenges are waiting for your answer on the organiser page.",
    );
    expect(line({ ...listed, waitingChallenges: 4, answerable: 1 })).toBe(
      "A challenge is waiting for your answer on the organiser page.",
    );
    // every waiting challenge is past its answer time: nothing to answer
    expect(line({ ...listed, waitingChallenges: 2, answerable: 0, timeText: () => "Wed 4 Nov, 18:00" })).toBe(
      "Challenges are open until Wed 4 Nov, 18:00.",
    );
    expect(line({ ...after, release: { expired: [], blocked: true, pending: 2 } })).toBe(
      "2 challenges are still waiting for your answer on the organiser page.",
    );
  });

  it("offers an attendee to settle another guest's ruled case that holds a share", () => {
    const b = baseInput();
    const view = depositState({
      ...b,
      phase: 2,
      openCases: 1,
      guest: {
        ...guest({ attended: true, sharePaid: 1n }),
        ruledCase: { wallet: "0x00000000000000000000000000000000000000ee", ruling: 2 },
      },
    });
    expect(view.action).toBe("settle");
    expect(view.button).toBe("Settle the ruling");
    // the card names the case it settles
    expect(view.lines.map((l) => l.text)).toEqual([
      "Kleros ruled on a case (0x0000…00ee).",
      "Settling splits its share among attendees.",
    ]);
    expect(view.foot).toBe("Anyone can settle it.");
    const named = depositState({
      ...b,
      phase: 2,
      openCases: 1,
      evidenceUrl: (id) => `https://resolve.kleros.io/cases/${id}`,
      guest: {
        ...guest({ attended: true, sharePaid: 1n }),
        ruledCase: {
          wallet: "0x00000000000000000000000000000000000000ee",
          ruling: 2,
          arbitratorDisputeID: 1000n,
          localDisputeID: 7n,
        },
      },
    });
    expect(named.lines[0]).toMatchObject({
      text: "Kleros ruled on case 1000 (0x0000…00ee).",
      linkIn: { label: "case 1000", href: "https://resolve.kleros.io/cases/7" },
    });
  });

  it("an organiser who deposited keeps the guest views for their own money", () => {
    const b = baseInput();
    const view = depositState({ ...b, organiser: true, phase: 2, guest: guest({ attended: true, claimable: 1n }) });
    expect(view.key).toBe("claim");
    expect(depositState({ ...galleryInput("withdraw"), organiser: true }).key).toBe("withdraw");
  });

  it("says Both spots for a capacity of two", () => {
    expect(text(depositState({ ...baseInput(), capacity: 2, stakerCount: 2 }))).toContain("Both spots are taken.");
    expect(text(depositState({ ...baseInput(), capacity: 3, stakerCount: 3 }))).toContain("All 3 spots are taken.");
  });

  it("a refunded guest keeps the reason", () => {
    expect(text(depositState({ ...baseInput(), phase: 3, guest: guest({ status: 3 }) }))).toContain(
      "The organiser cancelled the event.",
    );
    const missed = depositState({
      ...baseInput(),
      phase: 0,
      guest: guest({ status: 3 }),
      history: { paidTx: FIXTURE.tx },
    });
    expect(text(missed)).toContain("Attendance was not confirmed in time.");
    expect(text(missed)).toContain("Refund transaction");
  });

  it("explains money from a split Kleros share, and not for an undelivered share", () => {
    const share = parseEther("0.013");
    const extra = parseEther("0.002");
    const paid = depositState({
      ...baseInput(),
      phase: 2,
      heldSplit: extra,
      guest: guest({ attended: true, sharePaid: share, claimable: extra }),
    });
    expect(text(paid)).toContain("You already have your share.");
    // a refused push: the claimable is the guest's own share, more than the split
    const owed = depositState({
      ...baseInput(),
      phase: 2,
      heldSplit: extra,
      guest: guest({ attended: true, sharePaid: share + extra, claimable: share + extra }),
    });
    expect(text(owed)).toBe("Thanks for coming. Here is your payout. ");
    const unclaimed = depositState({
      ...baseInput(),
      phase: 2,
      heldSplit: extra,
      guest: guest({ attended: true, claimable: share + extra }),
    });
    expect(text(unclaimed)).toContain("It includes 0.002 ETH from a split Kleros case share.");
    expect(
      text({
        ...depositState({
          ...baseInput(),
          phase: 2,
          heldSplit: extra,
          heldSplitCount: 2,
          guest: guest({ attended: true, claimable: share + extra }),
        }),
      }),
    ).toContain("It includes 0.002 ETH from 2 split Kleros case shares.");
    expect(
      text(
        depositState({
          ...baseInput(),
          phase: 2,
          heldSplit: extra,
          heldSplitCount: 2,
          guest: guest({ attended: true, sharePaid: share, claimable: extra }),
        }),
      ),
    ).toContain("This extra is 2 Kleros cases' held shares, split among attendees.");
  });

  it("a closed-out guest keeps the deposit transaction", () => {
    const b = baseInput();
    const hist = { txHash: FIXTURE.tx, paidTx: FIXTURE.tx };
    const withdrawn = depositState({ ...b, phase: 3, guest: guest({ status: 3 }), history: hist });
    expect(withdrawn.lines).toHaveLength(2);
    expect(withdrawn.lines[1]?.link?.label).toBe("Deposit");
    expect(withdrawn.lines[1]?.link2?.label).toBe("Refund");
    const paid = depositState({ ...galleryInput("paid-out"), history: hist });
    expect(paid.lines[1]?.link?.label).toBe("Deposit");
    expect(paid.lines[1]?.link2?.label).toBe("Payout");
    const off = depositState({ ...b, phase: 2, guest: guest({ status: 1 }), history: { txHash: FIXTURE.tx } });
    expect(off.key).toBe("not-attended");
    expect(off.lines[1]?.link?.label).toBe("Deposit");
  });

  it("names the address a payout was claimed to, never the wallet that refused it", () => {
    const to = "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f" as const;
    const p = galleryInput("paid-out");
    const done = depositState({ ...p, history: { txHash: FIXTURE.tx, paidTx: FIXTURE.tx, paidTo: to } });
    expect(done.lines[0]?.text).toBe("Sent to 0x2361…1E8f, the address you chose.");
    const me = p.wallet.address!.slice(0, 6);
    expect(done.lines.map((l) => l.text).join(" ")).not.toContain(me);
    const held = depositState({ ...p, openCases: 1, history: { txHash: FIXTURE.tx, paidTx: FIXTURE.tx, paidTo: to } });
    expect(held.label).toBe("Paid so far");
    expect(held.lines[0]?.text).toBe("Sent to 0x2361…1E8f. A share is still held.");
    // paid to the wallet itself (a checksummed log address, a lower-case wallet): the usual line
    const own = depositState({
      ...p,
      history: {
        txHash: FIXTURE.tx,
        paidTx: FIXTURE.tx,
        paidTo: p.wallet.address!.toUpperCase().replace("0X", "0x") as `0x${string}`,
      },
    });
    expect(own.lines[0]?.text).toMatch(/^Sent to 0x.*\. All done\.$/);
  });

  it("a final refusal leaves no Luma line under the button", () => {
    const refusal = (errorName: string) =>
      depositState({
        ...baseInput(),
        guest: guest({ status: 0 }),
        send: { account: FIXTURE.wallet, status: "error", errorKind: "refused", errorName },
      });
    for (const name of ["TooLate", "EventFull", "WasRejected"]) expect(refusal(name).foot).toBeNull();
    expect(refusal("SomethingElse").foot).toBe("Then give Luma your deposit link.");
  });

  it("hides the invite row once every spot is taken, and says how many spots an empty event has", () => {
    expect(depositState({ ...galleryInput("already"), capacity: 2, stakerCount: 2 }).full).toBe(true);
    expect(depositState({ ...galleryInput("already"), capacity: 3, stakerCount: 2 }).full).toBeUndefined();
    const empty = depositState({ ...galleryInput("rest"), guests: 0, capacity: 1 });
    expect(text(empty)).toContain("Be the first to deposit · 1 spot left.");
  });

  it("a final ruling not recorded yet is never 'jurors are deciding'", () => {
    const view = depositState(galleryInput("execute"));
    expect(view.key).toBe("execute");
    expect(view.action).toBe("execute");
    expect(text(view)).toContain("Kleros jurors ruled you came.");
    expect(text(view)).not.toContain("deciding");
    const plain = depositState({ ...galleryInput("execute"), canExecute: false });
    expect(plain.key).toBe("disputed");
    expect(plain.button).toBe("Waiting for the ruling to be recorded");
  });
});

describe("depositState, round 7 fixes", () => {
  it("keeps the spots-left line on a capped event once a wallet connects", () => {
    const b = galleryInput("ready");
    const view = depositState({ ...b, capacity: 3, guests: 2, stakerCount: 2 });
    expect(view.key).toBe("ready");
    expect(view.lines.map((l) => l.text)).toEqual([
      "2 deposits so far · 1 spot left.",
      expect.stringMatching(/^From /),
    ]);
    // no cap: only the wallet line
    expect(depositState({ ...b, capacity: undefined, guests: 2 }).lines).toHaveLength(1);
    // the count still loading: no empty line
    expect(depositState({ ...b, capacity: 3, guests: undefined }).lines.map((l) => l.text)).not.toContain("");
  });

  it("asks an attendee to settle a ruled case before releasing payouts", () => {
    const r = galleryInput("release");
    const view = depositState({
      ...r,
      openCases: 1,
      guest: { ...r.guest!, ruledCase: { wallet: FIXTURE.wallet, ruling: 2 } },
    });
    expect(view.key).toBe("resolve");
    expect(view.action).toBe("settle");
    expect(view.button).toBe("Settle the ruling");
    expect(view.lines.map((l) => l.text)).toEqual([
      "Kleros ruled on a case (0x4a8F…2c1E).",
      "Settle it first so it counts in the split.",
    ]);
    // none ruled: the release as before
    expect(depositState({ ...r, openCases: 1 }).key).toBe("release");
  });

  it("tells the organiser to settle ruled cases before releasing", () => {
    const b = baseInput();
    const end = b.eventEnd;
    const after = {
      ...b,
      organiser: true,
      stakerCount: 3,
      phase: 1,
      challengeEndsAt: end + 86_400,
      chainNow: end + 2 * 86_400,
      release: { expired: [], blocked: false },
    };
    const line = (over: Partial<DepositInput>) => depositState({ ...after, ...over }).lines[0]?.text;
    expect(line({ ruledCases: 1, openCases: 2 })).toBe(
      "Kleros has ruled on a case. Settle it on the organiser page, then release payouts.",
    );
    expect(line({ ruledCases: 2, openCases: 2 })).toBe(
      "Kleros has ruled on 2 cases. Settle them on the organiser page, then release payouts.",
    );
  });

  it("an event nobody deposited in stays ended after the deadline on the organiser's card", () => {
    const b = baseInput();
    const end = b.eventEnd;
    const view = depositState({
      ...b,
      organiser: true,
      stakerCount: 0,
      claimDeadline: end + 7 * 86_400,
      chainNow: end + 8 * 86_400,
      heldAtEnd: false,
    });
    expect(view.lines[0]?.text).toBe("No guest had a deposit when the event ended, so there is nothing to confirm.");
  });

  it("says why Deposit is locked while this wallet's other send confirms", () => {
    const b = galleryInput("ready");
    const view = depositState({ ...b, busy: true, busyElsewhere: { hash: FIXTURE.tx } });
    expect(view.disabled).toBe(true);
    expect(view.lines[0]?.text).toBe("Wait: your other transaction is confirming.");
    expect(view.lines).toHaveLength(2);
  });

  it("links a 'came' or 'no ruling' Kleros ruling to the case", () => {
    const r = galleryInput("ruled");
    const c = r.guest!.challenge!;
    for (const ruling of [0, 1]) {
      const view = depositState({
        ...r,
        evidenceUrl: (id) => `https://resolve.kleros.io/cases/${id}`,
        guest: { ...r.guest!, challenge: { ...c, isRuled: true, ruling } },
      });
      expect(view.key).toBe("resolve");
      expect(view.lines[0]?.link).toBeDefined();
    }
  });

  describe("a finished release, settle or ruling from the card", () => {
    const HASH = `0x${"ab".repeat(32)}` as const;
    const claim = galleryInput("claim");
    const done = (action: "release" | "resolve" | "settle" | "execute", over: Partial<DepositInput> = {}) =>
      depositState({
        ...claim,
        moneySend: {
          account: claim.wallet.address,
          action,
          status: "success",
          hash: HASH,
          joins: action === "resolve",
          finishedAt: claim.wallNow,
        },
        ...over,
      });
    it.each([
      ["release", "Payouts released."],
      ["resolve", "You joined the list."],
      ["settle", "Kleros case settled."],
      ["execute", "Ruling recorded."],
    ] as const)("%s: notes it with its transaction above the next state", (action, text) => {
      const view = done(action);
      expect(view.key).toBe("claim");
      expect(view.lines[0]?.text).toBe(text);
      expect(view.lines[0]?.link?.href).toBe(`https://etherscan.io/tx/${HASH}`);
      // two lines at most: the card keeps its height
      expect(view.lines.length).toBeLessThanOrEqual(2);
    });
    it.each(["release", "resolve", "settle", "execute"] as const)("%s: not for another wallet", (action) => {
      const view = depositState({
        ...claim,
        moneySend: {
          account: "0x00000000000000000000000000000000000000b0",
          action,
          status: "success",
          hash: HASH,
          finishedAt: claim.wallNow,
        },
      });
      expect(JSON.stringify(view.lines)).not.toContain(HASH);
    });
    it.each(["release", "resolve", "settle", "execute"] as const)("%s: not beside an error", (action) => {
      const view = done(action, { guest: { ...claim.guest! } });
      const errView = depositState({
        ...claim,
        moneySend: { account: claim.wallet.address, action: "claim", status: "error", errorKind: "refused" },
      });
      expect(errView.lines.some((l) => l.tone === "err")).toBe(true);
      expect(JSON.stringify(errView.lines)).not.toContain(HASH);
      expect(view.lines[0]?.link).toBeDefined();
    });
    it("is gone a few minutes later", () => {
      const view = done("release", { wallNow: claim.wallNow + 6 * 60_000 });
      expect(JSON.stringify(view.lines)).not.toContain("Payouts released.");
    });
  });

  describe("the organiser's own card after the release", () => {
    const org = (over: Partial<DepositInput>) =>
      depositState({ ...galleryInput("organiser"), phase: 2, allPaid: false, ...over }).lines[0]?.text;
    it("points to a ruled case to settle, then to a held share, then to the organiser page", () => {
      expect(org({ openCases: 2, ruledCases: 1 })).toBe(
        "Payouts have been released. Kleros has ruled on a case: settle it on the organiser page.",
      );
      expect(org({ openCases: 2, ruledCases: 2 })).toBe(
        "Payouts have been released. Kleros has ruled on 2 cases: settle them on the organiser page.",
      );
      expect(org({ openCases: 1, ruledCases: 0 })).toBe(
        "Payouts have been released. A share is held for a Kleros case.",
      );
      expect(org({ openCases: 3 })).toBe("Payouts have been released. Shares are held for 3 Kleros cases.");
      expect(org({ openCases: 0 })).toBe("Payouts have been released. Track them on the organiser page.");
    });
  });

  it("an organiser left off their own list is pointed to the Attendance tab, never to a paid challenge", () => {
    const b = galleryInput("challenge");
    const view = depositState({
      ...b,
      organiser: true,
      organiserAttendanceHref: "/organise/0xabc/attendance",
    });
    expect(view.key).toBe("organiser");
    expect(view.action).toBe("none");
    expect(view.lines[0]?.text).toBe("You organise this event and are not on the list.");
    expect(view.lines[1]?.link?.href).toBe("/organise/0xabc/attendance");
    expect(view.lines.length).toBeLessThanOrEqual(2);
  });
});

describe("depositState: round 9 fixes", () => {
  const HASH9 = `0x${"ab".repeat(32)}` as const;
  const OTHER = "0x00000000000000000000000000000000000000ee" as const;
  const texts = (v: ReturnType<typeof depositState>) => v.lines.map((l) => l.text);

  it("the organiser's card points to a ruled case while challenges are still open", () => {
    const b = baseInput();
    const end = b.eventEnd;
    const inWindow = {
      ...b,
      organiser: true,
      stakerCount: 3,
      phase: 1,
      challengeEndsAt: end + 86_400,
      chainNow: end + 3_600,
      timeText: () => "Mon 30 Nov, 05:48",
    };
    const line = (over: Partial<DepositInput>) => depositState({ ...inWindow, ...over }).lines[0]?.text;
    expect(line({ ruledCases: 1, openCases: 1 })).toBe("Kleros has ruled on a case: settle it on the organiser page.");
    expect(line({ ruledCases: 2, openCases: 2 })).toBe(
      "Kleros has ruled on 2 cases: settle them on the organiser page.",
    );
    expect(line({ ruledCases: 0, openCases: 1 })).toBe("Challenges are open until Mon 30 Nov, 05:48.");
    // a challenge to answer comes first
    expect(line({ ruledCases: 1, openCases: 1, waitingChallenges: 1 })).toBe(
      "A challenge is waiting for your answer on the organiser page.",
    );
  });

  describe("an attendee who has not claimed, with another guest's ruled case", () => {
    const c = galleryInput("claim");
    const share = 12500000000000000n;
    const withRuling = (ruling: number, over: Partial<DepositInput> = {}) =>
      depositState({
        ...c,
        openCases: 2,
        attendeeCount: 2,
        payoutShare: share,
        guest: { ...c.guest!, claimable: share, ruledCase: { wallet: OTHER, ruling } },
        ...over,
      });
    it.each([2, 0])("ruling %i: claim now, or settle first for the higher payout", (ruling) => {
      const view = withRuling(ruling);
      // never a toll on the guest's own money: Claim stays the button, settling is an inline option
      expect(view.action).toBe("claim");
      expect(view.button).toBe("Claim");
      expect(view.label).toBe("Ready to claim");
      // 0.0125 + 0.0125 / (2 attendees + 1 case still open) = 0.016667
      expect(texts(view)[0]).toBe("Kleros ruled on a case (0x0000…00ee).");
      expect(view.lines[1]?.action).toEqual({ label: "Settle it first to get ≈0.016667 ETH", id: "settle" });
    });
    it("ruling 1 (came): the plain claim", () => {
      const view = withRuling(1);
      expect(view.action).toBe("claim");
    });
    it("a failed settle never blocks the claim", () => {
      const view = withRuling(2, {
        moneySend: { account: c.wallet.address, action: "settle", status: "error", errorKind: "refused" },
      });
      expect(view.action).toBe("claim");
      expect(view.lines[0]?.tone).toBe("err");
    });
  });

  describe("paid attendees once the only open case was ruled came", () => {
    const p = galleryInput("paid-out");
    it("paid out, not paid so far", () => {
      const view = depositState({
        ...p,
        openCases: 1,
        guest: { ...p.guest!, ruledCase: { wallet: OTHER, ruling: 1 }, cameRuled: 1 },
      });
      expect(view.label).toBe("Paid out");
      expect(texts(view)).toEqual([
        "Kleros ruled on a case (0x0000…00ee).",
        "It says they came: their share goes to them.",
      ]);
    });
    it("still paid so far with another case open", () => {
      const view = depositState({
        ...p,
        openCases: 2,
        guest: { ...p.guest!, ruledCase: { wallet: OTHER, ruling: 1 }, cameRuled: 1 },
      });
      expect(view.label).toBe("Paid so far");
      const unruled = depositState({ ...p, openCases: 2, guest: { ...p.guest!, cameRuled: 1 } });
      expect(unruled.label).toBe("Paid so far");
      expect(texts(unruled)[0]).toBe("A share is held for a Kleros case.");
    });
  });

  it("a settle success keeps the line that explains the extra", () => {
    const c = galleryInput("claim");
    const view = depositState({
      ...c,
      heldSplit: 4166666666666666n,
      heldSplitCount: 1,
      guest: { ...c.guest!, sharePaid: 12500000000000000n, claimable: 4166666666666666n },
      moneySend: {
        account: c.wallet.address,
        action: "settle",
        status: "success",
        hash: HASH9,
        finishedAt: c.wallNow,
      },
    });
    expect(texts(view)).toEqual([
      "Kleros case settled.",
      "This extra is a Kleros case's held share, split among attendees.",
    ]);
  });

  it("a guest already saved on the list is told so, never pointed to a challenge", () => {
    const a = galleryInput("already");
    const after = { ...a, chainNow: a.eventEnd + 60, claimDeadline: a.eventEnd + 7 * 86_400 };
    const saved = depositState({ ...after, guest: { ...a.guest!, attended: true } });
    expect(texts(saved)[0]).toBe("You are on the attendance list.");
    expect(texts(saved)[1]).toMatch(/^The organiser closes it by /);
    expect(JSON.stringify(saved.lines)).not.toContain("challenge");
    const noDue = depositState({ ...after, claimDeadline: undefined, guest: { ...a.guest!, attended: true } });
    expect(texts(noDue)[1]).toBe("Next, the organiser closes the list.");
    // not on the list yet: the challenge line as before
    expect(texts(depositState(after))[1]).toBe("Check you are on it, or challenge in time.");
  });

  it("a turned-away guest is never offered the deposit link, even before the refund date loads", () => {
    const r = galleryInput("refunded");
    const view = depositState({ ...r, history: { txHash: r.history!.txHash } });
    expect(view.action).not.toBe("copy");
    expect(view.label).toBe("Turned away");
  });
});

describe("depositState: round 10 fixes", () => {
  const HASH10 = `0x${"cd".repeat(32)}` as const;
  const OTHER = "0x00000000000000000000000000000000000000ee" as const;
  const texts = (v: ReturnType<typeof depositState>) => v.lines.map((l) => l.text);

  it("after one settle, a second ruled case says so, with the rise kept on the card", () => {
    const s = galleryInput("settle-first");
    const settled = depositState({
      ...s,
      moneySend: {
        account: s.wallet.address,
        action: "settle",
        status: "success",
        hash: HASH10,
        finishedAt: s.wallNow,
      },
    });
    expect(settled.action).toBe("claim");
    // the next ruled case takes the line under the success line
    expect(texts(settled)[0]).toBe("Kleros case settled.");
    expect(settled.lines[1]?.action).toEqual({ label: "Also settle case 1713 (0x0000…00ee)", id: "settle" });
    const named = depositState({
      ...s,
      moneySend: {
        account: s.wallet.address,
        action: "settle",
        status: "success",
        hash: HASH10,
        finishedAt: s.wallNow,
        settledCase: { wallet: "0x00000000000000000000000000000000000000dd", arbitratorDisputeID: 1712n },
      },
    });
    expect(texts(named)[0]).toBe("Case 1712 (0x0000…00dd) settled.");
    const released = depositState({
      ...s,
      moneySend: {
        account: s.wallet.address,
        action: "release",
        status: "success",
        hash: HASH10,
        finishedAt: s.wallNow,
      },
    });
    expect(texts(released)[0]).toBe("Payouts released.");
    expect(released.lines[1]?.action?.label).toBe("Also settle case 1713 (0x0000…00ee)");
    // without a success line, the two usual lines
    const plain = depositState(s);
    expect(texts(plain)[0]).toBe("Kleros ruled on case 1713 (0x0000…00ee).");
    expect(plain.lines[1]?.action?.label).toBe("Settle it first to get ≈0.016667 ETH");
  });

  it("a claim while Kleros cases still hold shares says the payout can still rise", () => {
    const c = galleryInput("claim");
    const two = depositState({ ...c, openCases: 2, guest: { ...c.guest!, cameRuled: 0 } });
    expect(two.action).toBe("claim");
    expect(texts(two)).toEqual(["Thanks for coming. Here is your payout.", "2 Kleros cases may still raise this."]);
    const one = depositState({ ...c, openCases: 1 });
    expect(texts(one)[1]).toBe("A Kleros case may still raise this.");
    const came = depositState({ ...c, openCases: 2, guest: { ...c.guest!, cameRuled: 2 } });
    expect(texts(came)).toEqual(["Thanks for coming. Here is your payout."]);
    // the line stays under a release's success line
    const after = depositState({
      ...c,
      openCases: 2,
      moneySend: {
        account: c.wallet.address,
        action: "release",
        status: "success",
        hash: HASH10,
        finishedAt: c.wallNow,
      },
    });
    expect(texts(after)).toEqual(["Payouts released.", "2 Kleros cases may still raise this."]);
  });

  it("late challenges after the window: the on-list card and the closed card say until when", () => {
    const o = galleryInput("on-list");
    const late = {
      ...o,
      challengeEndsAt: o.chainNow! - 60,
      timeText: () => "Tue 1 Dec, 09:27 GMT",
      release: { expired: [], blocked: true, pending: 2, releasableAt: o.chainNow! + 80_000 },
    };
    expect(texts(depositState(late))).toEqual([
      "You are on the list.",
      "Payouts can start after Tue 1 Dec, 09:27 GMT.",
    ]);
    const one = depositState({ ...late, release: { ...late.release, pending: 1 } });
    expect(texts(one)[1]).toBe("Payouts can start after Tue 1 Dec, 09:27 GMT.");
    // unknown: the plain line
    expect(texts(depositState({ ...late, release: undefined }))[1]).toBe("Challenges have closed. Payouts come next.");
    // a visitor without a wallet
    const visitor = depositState({
      ...late,
      wallet: { ...late.wallet, status: "disconnected", address: undefined, chainId: undefined },
    });
    expect(texts(visitor)[0]).toBe("Payouts can start after Tue 1 Dec, 09:27 GMT.");
  });

  describe("a token the contract cannot take", () => {
    const b = baseInput();
    const token = {
      ...b,
      asset: { symbol: "FEE", decimals: 18, token: "0x00000000000000000000000000000000000000fe" as const },
      amount: 25n * 10n ** 18n,
      tokenBalance: 100n * 10n ** 18n,
      allowance: 25n * 10n ** 18n,
    };
    const refused = (errorName: string, over: Partial<DepositInput> = {}) =>
      depositState({
        ...token,
        send: { account: FIXTURE.wallet, status: "error", errorKind: "refused", errorName },
        ...over,
      });
    it("a fee on transfers is final", () => {
      const view = refused("WrongAmount");
      expect(texts(view)).toEqual([
        "This token keeps a fee on each transfer.",
        "Deposits cannot work. Tell the organiser.",
      ]);
      expect(view.button).toBe("Cannot deposit");
      expect(view.disabled).toBe(true);
      expect(view.foot).toBeNull();
    });
    it("a refused transfer with enough balance and allowance is final", () => {
      const view = refused("TransferFailed");
      expect(texts(view)[0]).toBe("This event's token refused the transfer.");
      expect(view.button).toBe("Cannot deposit");
      expect(view.disabled).toBe(true);
    });
    it("a refused transfer with too little allowance offers the approval again", () => {
      const view = refused("TransferFailed", { allowance: 0n });
      expect(view.action).toBe("approve");
      expect(view.button).toBe("Allow 25 FEE");
      expect(texts(view)[0]).toBe("The token refused the transfer.");
    });
    it("a refused transfer with unknown balances can be tried again", () => {
      const view = refused("TransferFailed", { allowance: undefined });
      expect(texts(view)).toEqual(["The token refused the transfer.", "Check your token balance and approval."]);
      expect(view.button).toBe("Try again");
    });
  });

  it("the organiser's card after an end with every guest turned away", () => {
    const b = galleryInput("organiser");
    const view = depositState({ ...b, chainNow: b.eventEnd + 60, heldAtEnd: false, stakerCount: 0 });
    expect(texts(view)[0]).toBe("No guest had a deposit when the event ended, so there is nothing to confirm.");
  });

  void OTHER;
});

describe("a deposit that failed once deposits closed or the event filled", () => {
  const texts = (v: ReturnType<typeof depositState>) => v.lines.map((l) => l.text);
  const reverted = {
    account: FIXTURE.wallet,
    status: "error" as const,
    errorKind: "reverted" as const,
    hash: FIXTURE.tx,
  };
  const refused = { account: FIXTURE.wallet, status: "error" as const, errorKind: "refused" as const };

  it("a revert after the end: says it failed, links it, and names the fee", () => {
    const b = baseInput();
    const view = depositState({ ...b, chainNow: b.eventEnd + 1, send: reverted });
    expect(view.key).toBe("closed");
    expect(view.label).toBe("Deposit failed");
    expect(texts(view)).toEqual(["Too late: deposits closed.", "Your 0.01 ETH stayed in your wallet."]);
    expect(view.lines[0]!.link?.href).toContain(FIXTURE.tx);
    expect(view.foot).toBe("Only the network fee was spent.");
    expect(view.button).toBe("Deposits closed");
  });

  it("a revert once full", () => {
    const view = depositState({ ...baseInput(), capacity: 40, stakerCount: 40, send: reverted });
    expect(view.key).toBe("full");
    expect(texts(view)[0]).toBe("Too late: the event filled up.");
    expect(view.button).toBe("Event full");
  });

  it("a refusal after the end: nothing was sent, so no fee and no link", () => {
    const b = baseInput();
    const view = depositState({ ...b, chainNow: b.eventEnd + 1, send: refused });
    expect(view.label).toBe("Not sent");
    expect(texts(view)).toEqual(["Deposits are closed.", "Your 0.01 ETH stayed in your wallet."]);
    expect(view.lines[0]!.link).toBeUndefined();
    expect(view.foot).toBeNull();
  });

  it("an ordinary failed deposit links its transaction", () => {
    const view = depositState({ ...baseInput(), send: reverted });
    expect(view.key).toBe("failed");
    expect(view.lines[1]!.link?.href).toContain(FIXTURE.tx);
  });
});

describe("a turned-away guest's card after deposits close", () => {
  const texts = (v: ReturnType<typeof depositState>) => v.lines.map((l) => l.text);
  const all = (v: ReturnType<typeof depositState>) => [...texts(v), v.foot];
  // no refund link: the rule takes the second line
  const turned = (over: Partial<DepositInput> = {}): DepositInput => {
    const b = galleryInput("refunded");
    return { ...b, history: { refundedAt: b.history!.refundedAt }, ...over };
  };

  it("while deposits are open it keeps the rule", () => {
    expect(texts(depositState(turned()))).toContain("This wallet cannot deposit again.");
  });

  it("on a cancelled event it says so instead", () => {
    const view = depositState(turned({ phase: 3 }));
    expect(all(view)).not.toContain("This wallet cannot deposit again.");
    expect(texts(view)).toContain("The organiser cancelled the event.");
  });

  it("after the end it drops the rule", () => {
    const b = turned();
    const view = depositState({ ...b, chainNow: b.eventEnd + 1 });
    expect(all(view)).not.toContain("This wallet cannot deposit again.");
    expect(view.button).toBe("Deposit returned");
  });

  it("with a refund link, the free slot is the foot", () => {
    const b = galleryInput("refunded");
    expect(depositState(b).foot).toBe("This wallet cannot deposit again.");
    expect(depositState({ ...b, phase: 3 }).foot).toBe("The organiser cancelled the event.");
    expect(depositState({ ...b, chainNow: b.eventEnd + 1 }).foot).toBeNull();
  });
});

describe("the challenge transaction on the guest card", () => {
  it("the challenged card links the fee's transaction", () => {
    const view = depositState(galleryInput("challenged"));
    expect(view.key).toBe("challenged");
    expect(view.lines[0]!.link?.label).toBe("Transaction");
    expect(view.lines[0]!.link?.href).toContain(FIXTURE.tx);
  });

  it("a guest Kleros ruled did not come keeps the deposit and challenge transactions", () => {
    const d = galleryInput("not-attended");
    const view = depositState({
      ...d,
      history: { txHash: FIXTURE.tx, challengeTx: FIXTURE.tx },
      guest: { ...d.guest!, challenge: { ...d.guest!.challenge, state: 3, ruling: 2 } },
    });
    expect(view.key).toBe("not-attended");
    expect(view.lines[1]!.link?.label).toBe("Deposit");
    expect(view.lines[1]!.link2?.label).toBe("Challenge");
  });
});

describe("depositState: round 12 fixes", () => {
  const texts = (v: ReturnType<typeof depositState>) => v.lines.map((l) => l.text);
  const OTHER = "0x00000000000000000000000000000000000000ee" as const;

  it("shows a deposit with more than 6 decimals exactly, never with ≈", () => {
    const b = baseInput();
    const view = depositState({ ...b, amount: 12345678900000000n, balance: parseEther("1") });
    expect(view.key).toBe("ready");
    const b2 = { ...b, amount: 12345678900000000n, asset: { ...b.asset, token: OTHER }, allowance: 0n };
    const approve = depositState({ ...b2, tokenBalance: parseEther("1") });
    expect(approve.button).toBe("Allow 0.0123456789 ETH");
    expect(JSON.stringify(approve)).not.toContain("≈");
  });

  describe("the event's last seconds before the end", () => {
    const b = baseInput();
    const at = (secondsBeforeEnd: number, over: Partial<DepositInput> = {}) =>
      depositState({ ...b, eventStart: b.eventEnd - 3600, chainNow: b.eventEnd - secondsBeforeEnd, ...over });
    it("still offers the deposit 16 s before the end", () => {
      expect(at(16).action).toBe("deposit");
    });
    it("holds the deposit back 10 s before the end", () => {
      const view = at(10);
      expect(view.key).toBe("closing");
      expect(view.button).toBe("Deposits closing");
      expect(view.disabled).toBe(true);
      expect(texts(view)).toEqual(["Deposits close in a few seconds.", "A deposit sent now would arrive too late."]);
    });
    it("a visitor is asked to connect, with the same reason", () => {
      const view = at(10, { wallet: { ...b.wallet, status: "disconnected", address: undefined, chainId: undefined } });
      expect(view.action).toBe("connect");
      expect(texts(view)[0]).toBe("Deposits close in a few seconds.");
    });
    it("a turned-away guest keeps their card", () => {
      const view = at(10, {
        guest: {
          status: 2,
          attended: false,
          claimable: 0n,
          claimableEth: 0n,
          sharePaid: 0n,
          challenge: { state: 0, matchEndsAt: 0, arbitratorDisputeID: 0n, deposit: 0n, localDisputeID: 0n },
        },
      });
      expect(view.key).toBe("refunded");
      expect(JSON.stringify(view)).toContain("This wallet cannot deposit again.");
    });
    it("is closed at the end", () => {
      expect(at(0).key).toBe("closed");
    });
    it("a deposit sent 20 s before the end still shows pending, then success", () => {
      const pendingInput = {
        send: { account: FIXTURE.wallet, status: "pending" as const, startedAt: FIXTURE.nowMs - 20_000 },
        sent: {
          data: "0xd0e30db0",
          value: b.amount.toString(),
          outcome: "pending" as const,
          hash: FIXTURE.tx,
          at: FIXTURE.nowMs - 19_000,
        },
      };
      expect(at(5, pendingInput).key).toBe("pending");
      expect(at(5, { send: { account: FIXTURE.wallet, status: "success", hash: FIXTURE.tx } }).key).toBe("done");
    });
  });

  describe("after the start, while deposits are open", () => {
    const b = baseInput();
    const live = { ...b, eventStart: b.chainNow!, eventEnd: b.chainNow! + 3600 };
    it("warns before an ETH deposit that a guest turned away now gets no refund", () => {
      for (const chainNow of [live.eventStart, live.eventEnd - 60]) {
        const view = depositState({ ...live, chainNow });
        expect(view.action).toBe("deposit");
        expect(view.foot).toBe("Not on the final list? No refund.");
        expect(view.lines[0]).toMatchObject({ text: "Started: deposit once you are let in.", tone: "warn" });
      }
    });
    it("warns in the token flow too, keeping its step lines", () => {
      const token = { ...live, asset: { ...live.asset, token: OTHER }, tokenBalance: b.amount };
      const approve = depositState({ ...token, allowance: 0n });
      expect(approve.action).toBe("approve");
      expect(approve.foot).toBe("Not on the final list? No refund.");
      expect(approve.lines[0]!.text).toMatch(/^Step 1 of 2/);
      const ready = depositState({ ...token, allowance: b.amount, chainNow: live.eventEnd - 60 });
      expect(ready.foot).toBe("Not on the final list? No refund.");
      expect(ready.lines[0]!.text).toMatch(/^Step 2 of 2/);
    });
    it("before the start, the usual Luma line", () => {
      expect(depositState(b).foot).toBe("Then give Luma your deposit link.");
    });
    it("a deposit made after the start is pasted in Luma to be checked in, not approved", () => {
      const view = depositState({ ...live, send: { account: FIXTURE.wallet, status: "success", hash: FIXTURE.tx } });
      expect(view.key).toBe("done");
      expect(view.foot).toBe("Send it to the organiser.");
    });
  });

  describe("a challenge in the window's last seconds", () => {
    const listed = {
      ...galleryInput("challenge"),
    };
    const ends = listed.challengeEndsAt!;
    it("is offered 16 s before the close, and held back 10 s before", () => {
      expect(depositState({ ...listed, chainNow: ends - 16 }).action).toBe("challenge");
      const closing = depositState({ ...listed, chainNow: ends - 10 });
      expect(closing.action).toBe("none");
      expect(closing.button).toBe("Challenges closing");
      expect(texts(closing)).toEqual([
        "Challenges close in a few seconds.",
        "A challenge sent now would arrive too late.",
      ]);
    });
    it("a challenge refused as too late says why and shows the closed card", () => {
      const view = depositState({
        ...listed,
        chainNow: ends - 30,
        moneySend: {
          account: listed.wallet.address,
          action: "challenge",
          status: "error",
          errorKind: "refused",
          errorName: "TooLate",
        },
      });
      expect(view.action).toBe("none");
      expect(view.button).toBe("Challenges closed");
      expect(texts(view)).toEqual(["Challenges have just closed.", "Nothing was sent."]);
    });
    it("an unknown refusal keeps the generic line", () => {
      const view = depositState({
        ...listed,
        chainNow: ends - 30,
        moneySend: { account: listed.wallet.address, action: "challenge", status: "error", errorKind: "refused" },
      });
      expect(texts(view)[0]).toBe("This would fail now. Nothing was sent.");
    });
  });

  it("the settle-first rise counts the payout share once, even with a refused (owed) payment", () => {
    const c = galleryInput("claim");
    const share = 12500000000000000n;
    const view = depositState({
      ...c,
      openCases: 2,
      attendeeCount: 2,
      payoutShare: share,
      // the push was refused: paid out on the books and owed back as claimable
      guest: { ...c.guest!, sharePaid: share, claimable: share, ruledCase: { wallet: OTHER, ruling: 2 } },
    });
    // 0.0125 + 0.0125 / 3 = 0.016667, not 0.0125 + 0.025 / 3
    expect(view.lines[1]?.action?.label).toBe("Settle it first to get ≈0.016667 ETH");
    const unknown = depositState({
      ...c,
      openCases: 2,
      attendeeCount: 2,
      guest: { ...c.guest!, claimable: share, ruledCase: { wallet: OTHER, ruling: 2 } },
    });
    expect(unknown.lines[1]?.action?.label).toBe("Settle it first to raise this");
  });

  it("a pending token approval kept under the event locks the card instead of offering Allow again", () => {
    const b = baseInput();
    const view = depositState({
      ...b,
      asset: { ...b.asset, token: OTHER },
      tokenBalance: b.amount,
      allowance: 0n,
      sent: { outcome: "pending", hash: FIXTURE.tx, at: FIXTURE.nowMs - 5000, data: "0x095ea7b3", value: "0" },
    });
    // the approval still confirming, as the card showed it before the reload
    expect(view.key).toBe("signing");
    expect(view.label).toBe("Allowing");
    expect(view.action).toBe("none");
  });
});

describe("depositState: a refund the wallet refused", () => {
  const texts = (v: ReturnType<typeof depositState>) => v.lines.map((l) => l.text);
  const b = baseInput();
  const owedTo = (status: number, phase: number, over: Partial<DepositInput> = {}) =>
    depositState({
      ...b,
      phase,
      ...over,
      guest: {
        status,
        attended: false,
        claimable: b.amount,
        claimableEth: 0n,
        sharePaid: 0n,
        challenge: { state: 0, matchEndsAt: 0, arbitratorDisputeID: 0n, deposit: 0n, localDisputeID: 0n },
      },
    });
  it("a turned-away guest is told so, with a claim for the refund", () => {
    const view = owedTo(2, 0);
    expect(view.label).toBe("Turned away");
    expect(view.action).toBe("claim");
    expect(view.button).toBe("Claim my refund");
    expect(texts(view)).toEqual(["Your wallet refused the refund.", "It waits here."]);
    expect(view.lines[1]!.action?.id).toBe("redirect");
    expect(view.foot).toBe("This wallet cannot deposit again.");
  });
  it.each([2, 3])("still a turned-away card in phase %i", (phase) => {
    const view = owedTo(2, phase, { chainNow: b.eventEnd + 60 });
    expect(view.label).toBe("Turned away");
    expect(view.button).toBe("Claim my refund");
    expect(view.foot).toBeNull();
  });
  it("a refund sent after a missed deadline that the wallet refused", () => {
    const view = owedTo(3, 0, { chainNow: b.eventEnd + 60, claimDeadline: b.eventEnd + 30 });
    expect(view.label).toBe("Deposit available");
    expect(view.action).toBe("withdraw");
    expect(texts(view)).toEqual(["Your wallet refused the refund.", "It waits here."]);
    expect(view.lines[1]!.action?.id).toBe("redirect");
  });
});

describe("depositState amounts after reloads and refunds", () => {
  it("keeps showing a token approval that is still confirming after a reload", () => {
    const g = galleryInput("approve");
    const data = encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: ["0x00000000000000000000000000000000000000ee", 12_500_000n],
    });
    const view = depositState({
      ...g,
      sent: { outcome: "pending", hash: FIXTURE.tx, at: FIXTURE.nowMs, data, value: "0" },
    });
    expect(view.label).toBe("Allowing");
    expect(view.amount).toBe("12.5");
    expect(view.unit).toBeUndefined();
    expect(view.lines[0]!.text).toBe("Confirming on Ethereum.");
  });

  it("says the network fee once, never 'About ≈'", () => {
    const g = galleryInput("approve");
    const view = depositState({ ...g, balance: 1_000_000_000_000n, fee: 183_456_789_012_345n });
    expect(view.lines[1]!.text).toBe("About 0.000183 ETH needed for the network fee.");
  });

  it("shows a cancelled event's full refund exactly, with no ≈", () => {
    const b = baseInput();
    const amount = 333_333_333_333_333_333n;
    const view = depositState({
      ...b,
      amount,
      asset: { symbol: "DAI", decimals: 18, token: "0x6B175474E89094C44Da98b954EedeAC495271d0F" },
      phase: 3,
      guest: {
        status: 1,
        attended: false,
        claimable: amount,
        claimableEth: 0n,
        sharePaid: 0n,
        challenge: { state: 0, matchEndsAt: 0, arbitratorDisputeID: 0n },
      },
    });
    expect(view.label).toBe("Event cancelled");
    expect(view.amount).toBe("0.333333333333333333");
  });
});

describe("depositState: a wallet that refuses payments", () => {
  it("says a claim this wallet refused cannot reach it, and offers another address", () => {
    const view = depositState(galleryInput("claim-refused"));
    expect(view.lines[0]!.text).toBe("This wallet refuses ETH. Nothing was sent.");
    expect(view.lines[1]!.action).toEqual({ label: "Send it to another address", id: "redirect" });
    // a token event names its token
    const g = galleryInput("claim-refused");
    const token = depositState({
      ...g,
      amount: 25_000_000n,
      asset: { symbol: "USDC", decimals: 6, token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" },
      guest: { ...g.guest!, claimable: 25_000_000n },
    });
    expect(token.lines[0]!.text).toBe("This wallet refuses USDC. Nothing was sent.");
  });

  it("tells an attendee their payout was sent and refused, links it, and offers another address", () => {
    const view = depositState(galleryInput("payout-refused"));
    expect(view.key).toBe("claim");
    expect(view.lines[0]!.text).toMatch(/^Your wallet refused the payout on \d+ \w+\.$/);
    expect(view.lines[0]!.linkIn?.href).toBe(`https://etherscan.io/tx/${FIXTURE.tx}`);
    expect(view.lines[1]!.action?.id).toBe("redirect");
  });

  it("treats a turned-away guest's and a missed deadline's refused refund the same way", () => {
    for (const state of ["refund-owed-dated", "deposit-refused"] as const) {
      const view = depositState(galleryInput(state));
      expect(view.lines[0]!.text, state).toMatch(/^Your wallet refused the refund on /);
      expect(view.lines[0]!.linkIn, state).toBeDefined();
      expect(view.lines[1]!.action?.id, state).toBe("redirect");
    }
    expect(depositState(galleryInput("refund-owed")).lines[0]!.text).toBe("Your wallet refused the refund.");
  });
});

describe("depositState: a Safe or smart account", () => {
  it("says the send waits in the account's queue, with a way out once it was rejected there", () => {
    const view = depositState(galleryInput("queued"));
    expect(view.key).toBe("earlier");
    expect(view.lines[0]!.text).toBe("Waiting in your smart account's queue.");
    expect(view.lines[1]!.action?.id).toBe("forget");
    expect(view.lines.map((l) => l.text).join(" ")).not.toMatch(/did not go through|Nothing left your wallet/);
  });
});

describe("depositState: round 13 fixes", () => {
  it("a guest left off the list is told where the deposit goes as soon as the challenge window closes", () => {
    const c = galleryInput("challenge");
    const view = depositState({
      ...c,
      history: { txHash: FIXTURE.tx },
      chainNow: c.challengeEndsAt! + 60,
    });
    expect(view.key).toBe("not-attended");
    expect(view.lines[0]!.text).toBe("Your deposit goes to the guests who came.");
    expect(view.lines[1]!.text).toBe("Transactions");
    expect(view.lines[1]!.link?.label).toBe("Deposit");
    expect(view.button).toBe("Challenges have closed");
  });

  it("a settled case says the deposit (and, when ruled against, the fee) did not come back", () => {
    const d = galleryInput("not-attended");
    const settled = (ruling: number) =>
      depositState({
        ...d,
        history: { txHash: FIXTURE.tx, challengeTx: FIXTURE.tx },
        guest: { ...d.guest!, challenge: { ...d.guest!.challenge, state: 3, ruling } },
      });
    expect(settled(2).button).toBe("Deposit and fee not returned");
    expect(settled(2).lines).toHaveLength(2);
    // no ruling returns half the fee left: only the deposit is lost
    expect(settled(0).button).toBe("Deposit not returned");
  });

  it("a deposit made before the event says how it comes back, and keeps the deposit link to copy", () => {
    const done = depositState(galleryInput("done"));
    expect(done.key).toBe("done");
    // a check-in alone does not bring it back: the guest is told to check the list after the event
    expect(done.lines.map((l) => l.text)).toEqual(["Come and check in, then check the list."]);
    expect(done.action).toBe("copy");
    expect(done.foot).toBe("Paste it in Luma for approval.");
    const live = depositState(galleryInput("live-done"));
    expect(live.lines.map((l) => l.text)).toEqual(["Check in on Luma, then check the list."]);
    expect(live.foot).toBe("Send it to the organiser.");
  });

  describe("a guest is told to check the list and challenge in time (the contract keeps a deposit otherwise)", () => {
    // a phone's deposit card: every line stays short
    const SHORT = 50;
    const after = () => {
      const a = galleryInput("already");
      return { ...a, chainNow: a.eventEnd + 60, claimDeadline: a.eventEnd + 7 * 86_400 };
    };

    it("after the event, before the list is closed", () => {
      const view = depositState(after());
      const lines = view.lines.map((l) => l.text);
      expect(lines[1]).toBe("Check you are on it, or challenge in time.");
      expect(lines.every((t) => t.length <= SHORT)).toBe(true);
    });

    it("the organiser is never told to challenge their own list", () => {
      const view = depositState({ ...after(), organiser: true });
      expect(JSON.stringify(view.lines)).not.toContain("challenge");
    });

    it("left off while challenges are open: the card says the deposit is lost without a challenge", () => {
      const view = depositState(galleryInput("challenge"));
      expect(view.key).toBe("challenge");
      expect(view.lines[0]).toEqual({ text: "Left off? Challenge, or lose your deposit.", tone: "warn" });
      expect(view.lines[1]?.text).toMatch(/^Challenges close /);
      expect(view.lines.every((l) => l.text.length <= SHORT)).toBe(true);
    });

    it("no line promises the deposit back for a check-in alone", () => {
      for (const s of ["done", "live-done", "already", "challenge"] as const) {
        const text = JSON.stringify(depositState(galleryInput(s)).lines);
        expect(text).not.toMatch(/check in to get it back/i);
      }
    });
  });
});
