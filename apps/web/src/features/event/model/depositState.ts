import { readableUnits } from "@kickback/core";
import { decodeFunctionData, erc20Abi, formatUnits, type Address, type Hash, type Hex } from "viem";

import { CLOSE_SLACK } from "@/lib/web3/chain-time/chainTime";
import type { SendErrorKind, SentTxOutcome } from "@/lib/web3/send";

export const DEPOSIT_STATES = [
  "rest",
  "nowallet",
  "connect",
  "wrongnet",
  "addchain",
  "approve",
  "ready",
  "insufficient",
  "signing",
  "pending",
  "done",
  "failed",
  "closed",
  "full",
  "already",
  "earlier",
  "dropped",
  "replaced",
  "refunded",
  "on-list",
  "listing",
  "challenge",
  "challenged",
  "disputed",
  "withdraw",
  "claim",
  "paid-out",
  "not-attended",
  "withdrawn",
  "checking",
  "restoring",
  "resolve",
  "release",
  "organiser",
  "execute",
  "closing",
] as const;

export type DepositStateKey = (typeof DEPOSIT_STATES)[number];

export type WalletStatus = "disconnected" | "connecting" | "connected";

/** The calls a guest makes besides the deposit: all money comes out through withdraw(to). */
export type MoneyAction =
  | "withdraw"
  | "claim"
  | "challenge"
  | "approve"
  | "resolve"
  | "release"
  | "execute"
  /** Settles another guest's ruled Kleros case (resolveChallenge(that guest)): anyone may. */
  | "settle";

/** The deposit() selector: the same for ETH and token events. */
export const DEPOSIT_DATA = "0xd0e30db0";

/**
 * The amount an ERC-20 approve(spender, amount) call data allows, or undefined when it is not an approval. A
 * malformed approval (it cannot be decoded) gives null: the card then shows the deposit it was sent for.
 */
export function approvedAmount(data: string): bigint | null | undefined {
  if (!data.toLowerCase().startsWith("0x095ea7b3")) return undefined;
  try {
    const { args } = decodeFunctionData({ abi: erc20Abi, data: data as Hex });
    return args[1] as bigint;
  } catch {
    return null;
  }
}

export interface GuestState {
  /** 0 None, 1 Staker, 2 Rejected, 3 Refunded. */
  status: number;
  attended: boolean;
  /** In the event's asset. */
  claimable: bigint;
  /** Challenge money, in ETH. */
  claimableEth: bigint;
  sharePaid: bigint;
  /** A pushed payment or refund in the event's asset that this wallet refused: it waits to be claimed. */
  owed?: bigint;
  challenge: {
    state: number;
    matchEndsAt: number;
    arbitratorDisputeID: bigint;
    /** ETH the guest paid to challenge. */
    deposit?: bigint;
    /** The Dispute Resolver's case number, where evidence is sent. */
    localDisputeID?: bigint;
    /** A Kleros case's ruling: 0 refused to rule, 1 came, 2 did not come. */
    ruling?: number;
    /** A case with Kleros: the jurors' ruling is final, so anyone can settle it. Undefined when unknown. */
    isRuled?: boolean;
    /** ETH paid to Kleros when the challenge was matched. */
    arbitrationPaid?: bigint;
    /** A case with Kleros, not final yet: the jurors' current ruling and its appeal window (end 0 = none yet). */
    appeal?: AppealInfo;
  };
  /** An attendee only: the first other guest's Kleros case that is ruled and not settled yet (anyone can settle it). */
  ruledCase?: { wallet: Address; ruling: number; arbitratorDisputeID?: bigint; localDisputeID?: bigint };
  /**
   * An attendee only: other guests' open Kleros cases with a final "came" ruling, not settled yet. Their held share
   * goes to that guest, so they can no longer raise the attendees' share. Undefined when unknown.
   */
  cameRuled?: number;
}

/** The contract's appealStatus(staker): the current ruling, the appeal window and what each side pays to appeal. */
export interface AppealInfo {
  /** 0 refused to rule, 1 attended, 2 did not attend. */
  ruling: number;
  start: number;
  end: number;
  /** The losing side (and both sides when the ruling is 0) must fund by then. */
  loserEnd: number;
  /** ETH the guest's side ("attended") pays to appeal. */
  costAttended: bigint;
  /** ETH the organiser's side ("did not attend") pays to appeal. */
  costAbsent: bigint;
  /**
   * The arbitrator says the ruling is final (disputeStatus Solved) but it has not been recorded on the Dispute
   * Resolver yet: anyone can record it with executeRuling.
   */
  final?: boolean;
}

/** The appeal deadline for one side: the winner has the full window, the loser (or anyone after a 0) half of it. */
export const appealDeadline = (a: AppealInfo, side: 1 | 2) => (a.ruling === side ? a.end : a.loserEnd);

export interface DepositInput {
  /** The contract's depositAmount, in the asset's smallest unit. */
  amount: bigint;
  /** The deposit's asset; `token` is undefined for ETH. */
  asset: { symbol: string; decimals: number; token?: Address };
  /** Unix seconds: the organiser can turn guests away until then. */
  eventStart?: number;
  /** Unix seconds: deposits are open until the event ends. */
  eventEnd: number;
  /** 0 Open, 1 Listed, 2 Finalized, 3 Cancelled. */
  phase: number;
  claimDeadline?: number;
  /** Unix seconds; 0 while the organiser is still adding names. */
  challengeEndsAt?: number;
  /** ETH a challenge costs (Kleros's fee for the case). */
  challengeDeposit?: bigint;
  /** 0 = no limit. */
  capacity?: number;
  stakerCount?: number;
  /** Kleros cases not settled yet: after the release, a lost case's held share raises every attendee's share. */
  openCases?: number;
  /** Phase 2: the contract's payoutShare, each attendee's share at the release (a settled case adds to it). */
  payoutShare?: bigint;
  /** Phase 2: nothing of the pool is still owed (`reservedPool` is 0): every attendee has been paid. */
  allPaid?: boolean;
  guest?: GuestState;
  /** True while the connected wallet's booking has not been read yet (loading, or the read failed). */
  guestUnknown?: boolean;
  moneySend?: {
    account?: Address;
    action: MoneyAction;
    amount?: bigint;
    /** The unit of `amount` when it is not the event's asset ("ETH" for challenge money). */
    unit?: string;
    /** A "resolve" that puts the guest on the list: "Joining the list", not "Settling the ruling". */
    joins?: boolean;
    status: "idle" | "pending" | "success" | "error";
    error?: string;
    /** "refused" when the dry run said the call would fail. */
    errorKind?: SendErrorKind;
    /** The contract's custom error behind a refusal ("TooLate"). */
    errorName?: string;
    /** Set once the wallet has signed: the transaction is confirming. */
    hash?: Hash;
    /** Date.now() when the send confirmed: its success line shows for a few minutes after. */
    finishedAt?: number;
    /** A "settle": the case it settled (the card's next ruled case is another one by then). */
    settledCase?: { wallet: Address; arbitratorDisputeID?: bigint };
    /** A claim or withdrawal sent to another address than the wallet itself (a wallet that refuses payments). */
    to?: Address;
  };
  /** Phase 1 after the challenge window: whether payouts can be released now, and with which expired challenges. */
  release?: {
    expired: readonly Address[];
    blocked: boolean;
    pending?: number;
    /** Unix seconds after which the release goes through (the last answer time of the challenges still open). */
    releasableAt?: number;
  };
  /** Wei, the network fee a challenge is expected to cost. */
  challengeFee?: bigint;
  busy?: boolean;
  /**
   * The send that makes `busy`, when this card did not start it (this wallet's send for another event or the
   * create page): the card says so instead of greying out Deposit with no reason. `hash` once the wallet gave one.
   */
  busyElsewhere?: { hash?: Hash };
  /** The latest block's time, unix seconds; the app's "now". */
  chainNow: number | undefined;
  chain: { id: number; name: string };
  wallet: {
    status: WalletStatus;
    address?: Address;
    chainId?: number;
    /** An injected wallet exists in this browser. */
    hasProvider: boolean;
    /** The guest pressed Connect in this visit. */
    asked: boolean;
    /** The wallet answered 4902: it does not know the app's chain. */
    needsChain: boolean;
    /** Adding the chain to the wallet failed or was declined. */
    chainFailed?: boolean;
    /** The add-chain prompt is open in the wallet. */
    addingChain?: boolean;
    /** The network-switch prompt is open in the wallet. */
    switching?: boolean;
    /** The last network switch was declined or failed. */
    switchFailed?: "declined" | "failed";
    /** The wallet is restoring the last session (page load), not a connect the guest started. */
    restoring?: boolean;
    /** The last Connect press could not load the wallet list (the connection dropped): nothing opened. */
    pickerFailed?: boolean;
  };
  /** ETH, read from the app's chain. */
  balance?: bigint;
  /** Token events: the wallet's token balance and what it lets the event take. */
  tokenBalance?: bigint;
  allowance?: bigint;
  /** Wei, the network fee the deposit is expected to cost. */
  fee?: bigint;
  /** This wallet's deposit logs; undefined while loading or disconnected. */
  history?: {
    txHash?: Hash;
    /** Unix seconds of the receipt deposit. */
    at?: number;
    /** Unix seconds the organiser turned the booking away (Rejected). */
    refundedAt?: number;
    /** The latest payment out of the event to this wallet. */
    paidTx?: Hash;
    /** Where that payment went: another address when the guest claimed to one (their wallet refused ETH). */
    paidTo?: Address;
    /** This wallet's challenge of the list: the transaction that paid the Kleros fee. */
    challengeTx?: Hash;
    /** The latest payment to this wallet that it refused (PaymentFailed), not taken since. */
    refusedTx?: Hash;
    /** Unix seconds of that refused payment. */
    refusedAt?: number;
  };
  /** The browser's record of the last deposit sent, as reconciled with the network. */
  sent?: {
    outcome: SentTxOutcome;
    hash: Hash;
    at: number;
    data?: string;
    value?: string;
    /** Sent from a Safe or another smart account: it waits in that account's own queue. */
    contractAccount?: boolean;
  } | null;
  send: {
    account?: Address;
    status: "idle" | "pending" | "success" | "error";
    /** Date.now() when the send started. */
    startedAt?: number;
    hash?: Hash;
    errorKind?: SendErrorKind;
    errorMessage?: string;
    /** The contract's custom error behind a refusal ("EventFull"). */
    errorName?: string;
  };
  /** Date.now(), for how long a transaction has been waiting. */
  wallNow: number;
  /** Wallets that have deposited so far. */
  guests?: number;
  /** The connected wallet is the event's organiser (owner). */
  organiser?: boolean;
  /** Challenges still waiting for the organiser's answer (the contract's waitingChallenges). */
  waitingChallenges?: number;
  /** Waiting challenges still inside their answer time (the organiser can still answer them). */
  answerable?: number;
  /** Wallets that ever deposited, from the Deposited logs (a refund does not lower it); undefined while loading. */
  depositsMade?: number;
  /** Whether any guest held a deposit at the end (false: nobody did, so nothing was ever due); undefined unknown. */
  heldAtEnd?: boolean;
  /** Open Kleros cases the jurors have ruled on but nobody has settled yet. */
  ruledCases?: number;
  /** Guests on the attendance list so far. */
  attendeeCount?: number;
  /** The organiser page of this event. */
  organiserHref?: string;
  /** The organiser's Attendance tab of this event, where they can add guests left off (themselves too). */
  organiserAttendanceHref?: string;
  /** The event's HeldShareSplit amounts added together: what each attendee got on top of the released share. */
  heldSplit?: bigint;
  /** How many held shares were split (HeldShareSplit logs with a non-zero amount). */
  heldSplitCount?: number;
  /** The arbitrator takes executeRuling from anyone (Kleros Court, or the local mock). */
  canExecute?: boolean;
  /** The chain's block explorer, when it has one. */
  explorer?: string;
  /** Formats unix seconds as a short date ("29 Oct"). */
  dayText: (unix: number) => string;
  /** Formats unix seconds as a deadline ("Wed 4 Nov, 18:00"). */
  timeText?: (unix: number) => string;
  /** Kleros Court's page for a case. */
  caseUrl?: (arbitratorDisputeID: bigint) => string | undefined;
  /** The Dispute Resolver's page for a case (its local dispute ID), where evidence is sent. */
  evidenceUrl?: (localDisputeID: bigint) => string | undefined;
  /** The wallet's chain by name, when the wallet is on another one. */
  chainName?: (id: number) => string | undefined;
}

export type Tone = "pri" | "warn" | "err";

/**
 * The inline actions a card line can carry: check the balance again, settle another guest's ruled case (or the
 * guest's own lost one, which pays them nothing, so it is never the card's main button), send the
 * money waiting here to another address (a wallet that refuses payments), forget a send a smart account's queue
 * dropped.
 */
export type LineActionId = "recheck" | "settle" | "resolve" | "redirect" | "forget";

/** The line action that opens "Send it to another address". */
export const REDIRECT_ACTION = { label: "Send it to another address", id: "redirect" } as const;

export interface StatusLine {
  text: string;
  tone?: Tone;
  link?: { label: string; href: string };
  /** A second link after the first ("Deposit · Refund transaction"). */
  link2?: { label: string; href: string };
  /** Part of the text itself as a link (`label` is a piece of `text`): "Kleros ruled on case 1712 (0x…)." */
  linkIn?: { label: string; href: string };
  /** An inline action the card wires up. */
  action?: { label: string; id: LineActionId };
  /** The line that explains the amount: a success line above the card replaces the other line, never this one. */
  keep?: true;
}

export type DepositAction =
  | "connect"
  | "switch"
  | "add-chain"
  | "deposit"
  | "approve"
  | "copy"
  | "none"
  | "withdraw"
  | "claim"
  | "challenge"
  | "resolve"
  | "release"
  | "execute"
  | "settle";

export interface DepositView {
  key: DepositStateKey;
  amount?: string;
  /** The unit after the amount; the deposit's asset when omitted. */
  unit?: string;
  /** Pending only: 1 under a minute, 2 under five, 3 stuck. */
  stage?: 1 | 2 | 3;
  label: string;
  lines: StatusLine[];
  receipt?: { tx: Hash; txLink: string; txUrl?: string; wallet: Address; when?: string };
  action: DepositAction;
  button: string;
  glyph?: "ring" | "arc";
  disabled?: boolean;
  /** The line under the button; null leaves it empty. */
  foot: string | null;
  /** Play the error shake when this view appears. */
  shake?: boolean;
  /** No action for this guest: the card shows the button text as a status, not a button. */
  status?: boolean;
  /** Done/already only: the event has ended, so the "tell friends" share row is hidden. */
  ended?: boolean;
  /** Done/already only: every spot is taken, so the invite row is hidden. */
  full?: boolean;
  /** Copy views without a receipt: the text the copy button copies. */
  copy?: string;
  /**
   * The one line that replaces the view's own lines under a success line (two lines in all, so the card keeps its
   * height): it says on its own what the view's two lines say.
   */
  afterSuccess?: StatusLine;
}

/** The first line of the organiser's own card on the guest page: what the event's step asks of them now. */
function organiserLine(input: DepositInput): string {
  const now = input.chainNow ?? 0;
  // stakerCount counts the deposits still held: none left means none to withdraw (refunded, or never made)
  const nobodyLeft = !input.stakerCount;
  // never deposited, or every deposit returned (unknown while the deposit logs load: true either way)
  const none =
    input.depositsMade === 0
      ? "No guest had deposited, so there is nothing to return."
      : input.depositsMade === undefined
        ? "No guest has a deposit to withdraw."
        : "No guest has a deposit left to withdraw.";
  // the challenges the organiser can still answer, or a count of all those waiting
  const waitingText = (n: number, still = "") =>
    `${n === 1 ? "A challenge is" : `${n} challenges are`} ${still}waiting for your answer on the organiser page.`;
  if (input.phase === 3)
    return nobodyLeft
      ? `You cancelled this event. ${none}`
      : "You cancelled this event. Guests can withdraw their full deposits.";
  if (input.phase === 2) {
    if (input.allPaid) return "Payouts have been released and every attendee has been paid.";
    const open = input.openCases ?? 0;
    const ruled = Math.min(input.ruledCases ?? 0, open);
    if (ruled > 0)
      return ruled === 1
        ? "Payouts have been released. Kleros has ruled on a case: settle it on the organiser page."
        : `Payouts have been released. Kleros has ruled on ${ruled} cases: settle them on the organiser page.`;
    if (open > 0)
      return open === 1
        ? "Payouts have been released. A share is held for a Kleros case."
        : `Payouts have been released. Shares are held for ${open} Kleros cases.`;
    return "Payouts have been released. Track them on the organiser page.";
  }
  if (input.phase === 1) {
    if (input.challengeEndsAt && now <= input.challengeEndsAt) {
      const waiting = input.answerable ?? input.waitingChallenges ?? 0;
      if (waiting > 0) return waitingText(waiting);
      // a case can be ruled while challenges are still open: anyone can settle it now (payouts wait for the window)
      const ruled = Math.min(input.ruledCases ?? 0, input.openCases ?? 0);
      if (ruled > 0)
        return ruled === 1
          ? "Kleros has ruled on a case: settle it on the organiser page."
          : `Kleros has ruled on ${ruled} cases: settle them on the organiser page.`;
      return input.timeText
        ? `Challenges are open until ${input.timeText(input.challengeEndsAt)}.`
        : "Challenges are open for now.";
    }
    if (input.release?.blocked) return waitingText(input.release.pending ?? 1, "still ");
    // settle first, so each ruling's result counts in the split
    const ruled = Math.min(input.ruledCases ?? 0, input.openCases ?? 0);
    if (ruled > 0)
      return ruled === 1
        ? "Kleros has ruled on a case. Settle it on the organiser page, then release payouts."
        : `Kleros has ruled on ${ruled} cases. Settle them on the organiser page, then release payouts.`;
    return "Challenges have closed. Release payouts on the organiser page.";
  }
  if (now < input.eventEnd) return "You organise this event. Guests deposit here.";
  if (input.heldAtEnd === false && !input.stakerCount)
    return "No guest had a deposit when the event ended, so there is nothing to confirm.";
  if (input.claimDeadline !== undefined && now > input.claimDeadline)
    return nobodyLeft
      ? `Attendance was not confirmed in time. ${none}`
      : "Attendance was not confirmed in time. Guests can withdraw their full deposits.";
  if (!input.stakerCount) return "No guest had a deposit when the event ended, so there is nothing to confirm.";
  return (input.attendeeCount ?? 0) > 0
    ? "Deposits are closed. Close the list on the organiser page."
    : "Deposits are closed. Confirm who came on the organiser page.";
}

export const DEFAULT_FOOT = "Then give Luma your deposit link.";
/**
 * After the start nobody can be turned away any more: the real risk for a walk-in is not being on the final list
 * after the event (no refund then), so the card says that before a deposit.
 */
export const LIVE_FOOT = "Not on the final list? No refund.";
/**
 * A check-in alone does not bring the deposit back: only the organiser's attendance list (or a challenge sent in
 * time) does, so a guest is told to check the list after the event. Short: it fits a 375px-wide card.
 */
export const AFTER_EVENT_LINE = (live: boolean) =>
  live ? "Check in on Luma, then check the list." : "Come and check in, then check the list.";
/** Before the list is closed: a guest left off who does not challenge in time loses the deposit. */
export const CHECK_LIST_LINE = "Check you are on it, or challenge in time.";
/** The line a live event's deposit card leads with, where it has room. */
export const LIVE_LINE = "Started: deposit once you are let in.";
/** A Connect press whose wallet list did not load (the connection dropped): nothing opened. */
const PICKER_FAILED: StatusLine = { text: "Could not open the wallet list. Try again.", tone: "err" };
export { CLOSE_SLACK };
/** A guest Kleros ruled did not come: the status in place of a button (the deposit and the Kleros fee are gone). */
export const LOST_BOTH = "Deposit and fee not returned";

const PENDING_STAGE_2_MS = 60_000;
const PENDING_STAGE_3_MS = 5 * 60_000;

/** "0.01" from 10^16 wei: an amount as the card prints it, without the unit. */
export const unitsText = (units: bigint, decimals = 18) => readableUnits(units, decimals);
/** The configured deposit, exactly as the organiser set it ("0.0123456789"): it is never rounded or marked "≈". */
export const exactUnitsText = (units: bigint, decimals = 18) => formatUnits(units, decimals);
/** "0.01" from 10^16 wei. */
export const ethText = (wei: bigint) => unitsText(wei, 18);

/** "14 s", "2 min 14 s". */
export function waitText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** "3 min", "2 h", "under a minute". */
export function agoText(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "under a minute";
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h`;
}

export const txHref = (explorer: string | undefined, hash: Hash) => (explorer ? `${explorer}/tx/${hash}` : undefined);

function guestsLine(guests: number | undefined, capacity: number | undefined): StatusLine {
  if (guests === undefined) return { text: "" };
  if (guests === 0)
    return {
      text: capacity
        ? `Be the first to deposit · ${capacity} ${capacity === 1 ? "spot" : "spots"} left.`
        : "Be the first to deposit.",
    };
  const spots = capacity ? Math.max(0, capacity - guests) : 0;
  const left = capacity ? ` · ${spots} ${spots === 1 ? "spot" : "spots"} left` : "";
  return { text: `${guests} ${guests === 1 ? "deposit" : "deposits"} so far${left}.` };
}

/** The card's one-line version of a send error, where the full sentence would wrap on a phone. */
const SHORT_ERRORS: Partial<Record<SendErrorKind, string>> = {
  busy: "Wait for the other action to finish.",
  "account-changed": "Wallet switched accounts. Try again.",
  "wrong-chain": "Wrong network. Switch and try again.",
  "no-account": "Connect your wallet first.",
  replaced: "Replaced in your wallet. Try again.",
  network: "Network did not answer. Try again.",
};

/**
 * What settling a ruled case pays the guest: what is left of both fees when Kleros ruled they came, half of it when
 * it refused to rule, nothing when it ruled they did not come (the rest goes to whoever sent the case to Kleros).
 */
export function resolveRefund(c: { deposit?: bigint; arbitrationPaid?: bigint; ruling?: number }): bigint {
  const deposit = c.deposit ?? 0n;
  const left = 2n * deposit - (c.arbitrationPaid ?? deposit);
  return c.ruling === 1 ? left : c.ruling === 2 ? 0n : left / 2n;
}

/** A wallet-side failure: only a rejection is the guest's own cancel. */
function walletText(message: string | undefined): string {
  const m = message ?? "";
  if (m.startsWith("Cancelled in your wallet")) return "Cancelled in your wallet. Nothing was sent.";
  if (/enough ETH|insufficient funds/i.test(m)) return "Not enough ETH. Nothing was sent.";
  return "Your wallet hit an error. Nothing was sent.";
}

export const depositsOpen = (phase: number, eventEnd: number, chainNow: number | undefined) =>
  phase === 0 && chainNow !== undefined && chainNow < eventEnd;

/** The event has started and deposits are still open: the organiser can no longer turn anyone away. */
export const isLive = (input: Pick<DepositInput, "phase" | "eventStart" | "eventEnd" | "chainNow">) =>
  input.phase === 0 &&
  input.eventStart !== undefined &&
  input.chainNow !== undefined &&
  input.chainNow >= input.eventStart &&
  input.chainNow < input.eventEnd;

/** The deposit card's state, from everything the page knows. Earlier rules win. */
/** How long a finished release, settle or ruling stays noted on the card. */
const SUCCESS_LINE_MS = 5 * 60_000;

const shortWallet = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

/**
 * The card for the connected wallet. A release, settle or ruling the wallet just sent from this card is noted in a
 * short line with its transaction, above the next state's first line (two lines, so the card keeps its height).
 */
export function depositState(input: DepositInput): DepositView {
  const inner = depositViewInner(input);
  // a Safe's or smart account's send waits in its own queue: say so, and let the guest forget one they rejected there
  const queued =
    input.wallet.status === "connected" &&
    input.sent?.outcome === "pending" &&
    input.sent.contractAccount === true &&
    (inner.key === "earlier" || inner.key === "pending" || inner.key === "signing") &&
    inner.button !== "Confirm in your wallet";
  const view: DepositView = queued
    ? {
        ...inner,
        lines: [
          { text: "Waiting in your smart account's queue.", tone: "pri" },
          { text: "Approve or reject it there.", action: { label: "I rejected it", id: "forget" } },
        ],
      }
    : inner;
  const ms = input.moneySend;
  const mine =
    !!ms?.account && !!input.wallet.address && ms.account.toLowerCase() === input.wallet.address.toLowerCase();
  if (!mine || input.wallet.status !== "connected" || ms.status !== "success" || !ms.hash) return view;
  // a claim or withdrawal sent to another address: said with that address, as it is not this wallet's balance
  const redirected = (ms.action === "claim" || ms.action === "withdraw") && !!ms.to;
  if (!redirected && !(["release", "resolve", "settle", "execute"] as MoneyAction[]).includes(ms.action)) return view;
  if (ms.finishedAt !== undefined && input.wallNow - ms.finishedAt > SUCCESS_LINE_MS) return view;
  if (view.key === "signing" || view.key === "earlier" || view.receipt || view.lines.some((l) => l.tone === "err"))
    return view;
  const sentUnit = ms.unit ?? input.asset.symbol;
  const sentText =
    ms.amount !== undefined
      ? `${unitsText(ms.amount, ms.unit === "ETH" ? 18 : input.asset.decimals)} ${sentUnit}`
      : undefined;
  const text = redirected
    ? `Sent ${sentText ? `${sentText} ` : ""}to ${shortWallet(ms.to!)}.`
    : ms.action === "release"
      ? "Payouts released."
      : ms.action === "execute"
        ? "Ruling recorded."
        : ms.action === "settle"
          ? ms.settledCase
            ? `${ms.settledCase.arbitratorDisputeID !== undefined ? `Case ${ms.settledCase.arbitratorDisputeID}` : "Kleros case"} (${shortWallet(ms.settledCase.wallet)}) settled.`
            : "Kleros case settled."
          : ms.joins
            ? "You joined the list."
            : "Ruling settled.";
  const href = txHref(input.explorer, ms.hash);
  const line: StatusLine = href
    ? { text, tone: "pri", link: { label: "Transaction", href } }
    : { text: `${text} Transaction ${ms.hash.slice(0, 6)}…${ms.hash.slice(-4)}.`, tone: "pri" };
  // the line that explains the amount stays; the state's generic line gives way
  const kept = view.afterSuccess ?? view.lines.find((l) => l.keep);
  return { ...view, afterSuccess: undefined, lines: kept ? [line, kept] : [line, ...view.lines].slice(0, 2) };
}

function depositViewInner(input: DepositInput): DepositView {
  const { amount, asset, chain, wallet, history, explorer } = input;
  const isToken = asset.token !== undefined;
  const sym = asset.symbol;
  const fmt = (units: bigint) => unitsText(units, asset.decimals);
  const timeText = input.timeText ?? input.dayText;
  const recheck = { label: "Check again", id: "recheck" as const };
  // another guest's ruled Kleros case, named so whoever settles it knows which one: "case 1712 (0x90F7…b906)",
  // the case number linking to its page
  const ruledName = (rc: NonNullable<GuestState["ruledCase"]>) =>
    `${rc.arbitratorDisputeID !== undefined ? `case ${rc.arbitratorDisputeID}` : "a case"} (${shortWallet(rc.wallet)})`;
  const ruledHref = (rc: NonNullable<GuestState["ruledCase"]>) =>
    (rc.localDisputeID !== undefined ? input.evidenceUrl?.(rc.localDisputeID) : undefined) ??
    (rc.arbitratorDisputeID !== undefined ? input.caseUrl?.(rc.arbitratorDisputeID) : undefined);
  const ruledLine = (rc: NonNullable<GuestState["ruledCase"]>, extra: Omit<StatusLine, "text">): StatusLine => {
    const href = ruledHref(rc);
    return {
      text: `Kleros ruled on ${ruledName(rc)}.`,
      ...(href && rc.arbitratorDisputeID !== undefined
        ? { linkIn: { label: `case ${rc.arbitratorDisputeID}`, href } }
        : {}),
      ...extra,
    };
  };
  // after the challenge window: late challenges still inside their answer time hold the release until then
  const r = input.release;
  const waitingLine =
    r?.blocked && r.releasableAt
      ? `Payouts can start after ${timeText(r.releasableAt)}.`
      : "Challenges have closed. Payouts come next.";
  const isDepositRecord = (r: DepositInput["sent"]) =>
    r?.data === DEPOSIT_DATA && r.value === (isToken ? "0" : amount.toString());
  const sent =
    isDepositRecord(input.sent) || (input.sent?.data === undefined && input.sent?.outcome === "pending")
      ? input.sent
      : null;
  const send =
    input.send.account?.toLowerCase() === wallet.address?.toLowerCase() ? input.send : { status: "idle" as const };
  // the deposit is a fixed amount the organiser typed: shown exactly, never rounded
  const amt = exactUnitsText(amount, asset.decimals);
  const connected = wallet.status === "connected" && wallet.address !== undefined;
  const onChain = connected && wallet.chainId === chain.id;
  // the event has started and deposits are still open: deposit once let in, a guest left off the final list gets nothing back
  const live = isLive(input);
  const depositFoot = live ? LIVE_FOOT : DEFAULT_FOOT;
  const deposit = { action: "deposit" as const, foot: depositFoot, disabled: input.busy };
  const receipt = (tx: Hash, when?: number) => ({
    tx,
    txUrl: txHref(explorer, tx),
    txLink: txHref(explorer, tx) ?? tx,
    wallet: wallet.address!,
    when: when === undefined ? undefined : input.dayText(when),
  });
  // after the end, before the list: tell a guest with a deposit what happens next
  const awaitingList = input.phase === 0 && input.chainNow !== undefined && input.chainNow >= input.eventEnd;
  const listDue = input.claimDeadline ? input.dayText(input.claimDeadline) : undefined;
  const me = wallet.address ? `${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}` : "";
  // an amount owed to the guest: a shortened figure keeps its "≈", so it never reads as exact
  const owed = (units: bigint, unit?: string) => (unit === "ETH" ? ethText(units) : fmt(units));
  // a guest the organiser has already saved on the list (before closing it) is told so: never pointed to a challenge
  const onList = !!input.guest?.attended;
  const awaitingLines: StatusLine[] = onList
    ? [
        { text: "You are on the attendance list.", tone: "pri" },
        input.organiser
          ? { text: listDue ? `Close it by ${listDue} on the organiser page.` : "Close it on the organiser page." }
          : { text: listDue ? `The organiser closes it by ${listDue}.` : "Next, the organiser closes the list." },
      ]
    : [
        {
          text: listDue ? `The organiser confirms who came by ${listDue}.` : "Next, the organiser confirms who came.",
          tone: "pri",
        },
        // the organiser adds themselves for free on the Attendance tab: never a paid challenge of their own list
        { text: input.organiser ? "You can add yourself to the list." : CHECK_LIST_LINE },
      ];
  // once the event has ended, Luma approval is over: the card keeps the proof and says what comes next
  const done = (tx: Hash, when?: number): DepositView => ({
    key: when === undefined ? "done" : "already",
    label: "Deposit sent",
    // before the end: how the deposit comes back (Luma is where guests are checked in; the list decides)
    lines: awaitingList ? awaitingLines : [{ text: AFTER_EVENT_LINE(live) }],
    receipt: receipt(tx, when),
    ...(awaitingList
      ? { action: "none" as const, button: "Waiting for the list", status: true, disabled: true, foot: null }
      : {
          action: "copy" as const,
          button: "Copy deposit link",
          // after the start the organiser checks the deposit on the Guests tab, which takes this link (Luma is only
          // for check-in): the guest sends it to the organiser
          foot: live ? "Send it to the organiser." : "Paste it in Luma for approval.",
        }),
    ended: awaitingList || undefined,
    full: (!!input.capacity && input.stakerCount !== undefined && input.stakerCount >= input.capacity) || undefined,
  });
  const etherscan = (hash: Hash) => {
    const href = txHref(explorer, hash);
    return href ? { label: "Etherscan", href } : undefined;
  };
  // the wallet's network prompt: one short line, so the card keeps its height
  const switchLine: StatusLine | undefined = wallet.switchFailed
    ? {
        text:
          wallet.switchFailed === "declined"
            ? "You declined the switch. Try again."
            : `Switch to ${chain.name} in your wallet app.`,
        tone: "err",
      }
    : undefined;
  const prompting = wallet.needsChain ? wallet.addingChain : wallet.switching;
  const switchOr = <T extends DepositView>(view: T): DepositView =>
    onChain
      ? view
      : {
          ...view,
          lines: switchLine && !wallet.needsChain ? [switchLine, ...view.lines.slice(1, 2)] : view.lines,
          action: wallet.needsChain ? "add-chain" : "switch",
          button: prompting
            ? "Confirm in your wallet"
            : wallet.needsChain
              ? `Add ${chain.name} to your wallet`
              : `Switch to ${chain.name}`,
          glyph: prompting ? "ring" : undefined,
          disabled: prompting || undefined,
          shake: view.shake || (switchLine !== undefined && !wallet.needsChain) || undefined,
        };

  const moneySend =
    input.moneySend?.account?.toLowerCase() === wallet.address?.toLowerCase() ? input.moneySend : undefined;
  // what a claim or withdrawal pays out: challenge money is ETH even in a token event
  const transferUnit = () =>
    isToken && input.guest && input.guest.claimable === 0n && input.guest.claimableEth > 0n ? "ETH" : sym;
  // the card's lines are short: a refusal gets one plain line, the full reason stays for the organiser pages
  const refusedWhy = (action: MoneyAction, name: string | undefined): string | undefined => {
    if (!name) return undefined;
    if (action === "challenge")
      return (
        {
          TooLate: "Challenges have just closed. Nothing was sent.",
          AlreadyChallenged: "You have already challenged. Nothing was sent.",
          AlreadyAttending: "You are on the list now. Nothing was sent.",
          NotAStaker: "This wallet has no deposit here. Nothing was sent.",
          NotListed: "The list is not open to challenges. Nothing was sent.",
        } as Record<string, string>
      )[name];
    if (action === "claim" || action === "withdraw")
      return (
        {
          TooLate: "The claim deadline has passed. Nothing was sent.",
          NothingToWithdraw: "Nothing is left to claim. Nothing was sent.",
          // the payment itself was refused: this wallet does not take the asset (a contract wallet, a blocked token)
          TransferFailed: `This wallet refuses ${transferUnit()}. Nothing was sent.`,
        } as Record<string, string>
      )[name];
    if (action === "release")
      return (
        {
          TooEarly: "Challenges are still open. Nothing was sent.",
          ChallengesPending: "A challenge is still waiting. Nothing was sent.",
          NotListed: "Payouts have already been released. Nothing was sent.",
        } as Record<string, string>
      )[name];
    if (action === "resolve" && name === "TooLate") return "The answer time has passed. Nothing was sent.";
    return undefined;
  };
  const errorFor = (action: MoneyAction): StatusLine | undefined =>
    moneySend?.status === "error" && moneySend.action === action
      ? {
          text:
            moneySend.errorKind === "refused"
              ? (refusedWhy(action, moneySend.errorName) ?? "This would fail now. Nothing was sent.")
              : moneySend.errorKind === "unconfirmed"
                ? "Sent, not confirmed yet. Check before retrying."
                : moneySend.errorKind === "reverted"
                  ? "It failed. Only the network fee was spent."
                  : moneySend.errorKind === "wallet"
                    ? walletText(moneySend.error)
                    : ((moneySend.errorKind && SHORT_ERRORS[moneySend.errorKind]) ??
                      moneySend.error ??
                      "Nothing was sent. Try again."),
          tone: moneySend.errorKind === "unconfirmed" ? "warn" : "err",
        }
      : undefined;
  const guest = connected ? input.guest : undefined;
  const refusedTransfer = () =>
    moneySend?.status === "error" &&
    (moneySend.action === "claim" || moneySend.action === "withdraw") &&
    moneySend.errorKind === "refused" &&
    moneySend.errorName === "TransferFailed";
  const readOnly = (
    key: DepositStateKey,
    label: string,
    lines: StatusLine[],
    value = amount,
    unit?: string,
    button = label,
  ): DepositView => ({
    key,
    label,
    lines,
    // the deposit itself is exact; any other amount is a computed one
    amount: value === amount && unit === undefined ? amt : owed(value, unit),
    unit,
    action: "none",
    button,
    disabled: true,
    status: true,
    foot: null,
  });
  const moneyAction = (
    key: "claim" | "withdraw",
    label: string,
    value: bigint,
    lines: StatusLine[],
    unit?: string,
    button?: string,
    foot: string | null = null,
  ): DepositView =>
    switchOr({
      key,
      // exactly the deposit back (a cancelled event, a turned-away refund): shown in full, like the deposit itself
      amount: value === amount && unit === undefined ? amt : owed(value, unit),
      unit,
      label,
      // this wallet refused the payment: the money can go to another address the guest owns instead
      lines: refusedTransfer()
        ? [errorFor("claim") ?? errorFor("withdraw")!, { text: "", action: REDIRECT_ACTION }]
        : [errorFor("claim") ?? errorFor("withdraw") ?? lines].flat(),
      action: key,
      button: button ?? (key === "claim" ? "Claim" : "Withdraw my deposit"),
      disabled: input.busy,
      foot,
    });

  if (connected && moneySend?.status === "pending") {
    // before the wallet signs, point to the wallet; after, the transaction is confirming
    const signed = moneySend.hash !== undefined;
    return {
      ...readOnly(
        "signing",
        moneySend.action === "claim"
          ? "Claiming"
          : moneySend.action === "withdraw"
            ? "Withdrawing"
            : moneySend.action === "challenge"
              ? "Sending challenge"
              : moneySend.action === "release"
                ? "Releasing payouts"
                : moneySend.action === "execute"
                  ? "Recording the ruling"
                  : moneySend.action === "resolve" || moneySend.action === "settle"
                    ? moneySend.joins
                      ? "Joining the list"
                      : "Settling the ruling"
                    : moneySend.action === "approve"
                      ? "Allowing"
                      : "Sending",
        signed
          ? [{ text: `Confirming on ${chain.name}.`, tone: "pri", link: etherscan(moneySend.hash!) }]
          : [{ text: "Open your wallet to confirm.", tone: "pri" }, { text: "Then wait for the network." }],
        moneySend.amount ?? amount,
        moneySend.unit ?? (moneySend.action === "challenge" ? "ETH" : undefined),
      ),
      button: signed ? "Confirming" : "Confirm in your wallet",
      glyph: signed ? "arc" : "ring",
      status: false,
    };
  }
  // a token approval for this event's deposit, still confirming after a reload: the same view as before it
  const approving =
    connected && isToken && input.sent?.outcome === "pending" && input.sent.data
      ? approvedAmount(input.sent.data)
      : undefined;
  if (approving !== undefined)
    return {
      ...readOnly(
        "signing",
        "Allowing",
        [{ text: `Confirming on ${chain.name}.`, tone: "pri", link: etherscan(input.sent!.hash) }],
        approving ?? amount,
      ),
      button: "Confirming",
      glyph: "arc",
      status: false,
    };
  if (connected && input.sent?.outcome === "pending" && input.sent.data && !isDepositRecord(input.sent))
    return {
      ...readOnly(
        "earlier",
        "Sending",
        [{ text: "An earlier transaction is still confirming.", link: etherscan(input.sent.hash) }],
        BigInt(input.sent.value ?? "0"),
        "ETH",
      ),
      // the amount that transaction sends, never the deposit it is not; none when it sends nothing
      ...(input.sent.value && input.sent.value !== "0"
        ? { amount: ethText(BigInt(input.sent.value)), unit: "ETH" }
        : { amount: "—", unit: "" }),
      button: "Confirming",
      glyph: "arc",
      status: false,
    };

  // the open Kleros cases that can still raise an attendee's share: a final "came" ruling sends its held share to
  // that guest instead
  const heldOpen = input.openCases ?? 0;
  const rising = Math.max(0, heldOpen - Math.min(guest?.cameRuled ?? 0, heldOpen));

  // money waiting for this wallet: a payout, a refund, or challenge money back
  if (guest && (guest.claimable > 0n || guest.claimableEth > 0n)) {
    const eth = guest.claimable === 0n;
    // an ETH event pays both amounts in one withdrawal; a token event pays them in their own units
    const value = isToken ? (eth ? guest.claimableEth : guest.claimable) : guest.claimable + guest.claimableEth;
    const unit = isToken && eth ? "ETH" : undefined;
    const both =
      guest.claimable > 0n && guest.claimableEth > 0n && isToken
        ? [{ text: `Plus ${ethText(guest.claimableEth)} ETH from your challenge.` }]
        : [];
    // a payment this wallet refused: "Your wallet refused the refund on 3 Dec.", the refused transaction linked, and
    // the way to send it to another address the guest owns (the same wallet is likely to refuse it again)
    const refusedHref = history?.refusedTx ? txHref(explorer, history.refusedTx) : undefined;
    const refusedLine = (what: "refund" | "payout"): StatusLine => {
      const on = history?.refusedAt !== undefined ? ` on ${input.dayText(history.refusedAt)}` : "";
      const label = `refused the ${what}${on}`;
      return { text: `Your wallet ${label}.`, ...(refusedHref ? { linkIn: { label, href: refusedHref } } : {}) };
    };
    const waitsHere: StatusLine = { text: "It waits here.", action: REDIRECT_ACTION };
    // turned away, but the wallet refused the refund: it waits here (a turned-away wallet never earns a share)
    if (guest.status === 2)
      return moneyAction(
        "claim",
        "Turned away",
        value,
        [refusedLine("refund"), waitsHere, ...both],
        unit,
        "Claim my refund",
        depositsOpen(input.phase, input.eventEnd, input.chainNow) || input.chainNow === undefined
          ? "This wallet cannot deposit again."
          : null,
      );
    if (input.phase === 3)
      return moneyAction(
        "withdraw",
        "Event cancelled",
        value,
        [{ text: "The organiser cancelled the event." }, { text: "Withdraw your full deposit below." }],
        unit,
      );
    if (input.phase === 0 && guest.status === 1)
      return moneyAction(
        "withdraw",
        "Deposit available",
        value,
        [{ text: "Attendance was not confirmed in time." }, { text: "Withdraw your full deposit below." }],
        unit,
      );
    // a refund someone sent after the missed deadline that this wallet refused: it waits here
    if (input.phase === 0 && guest.status === 3)
      return moneyAction("withdraw", "Deposit available", value, [refusedLine("refund"), waitsHere], unit);
    // the payout was pushed to this wallet and refused (owed): said, with the refused transaction, before anything
    // else, so the guest knows a payment was tried and can send it elsewhere
    if (input.phase === 2 && guest.attended && (guest.owed ?? 0n) > 0n && history?.refusedTx)
      return moneyAction("claim", "Ready to claim", value, [refusedLine("payout"), waitsHere, ...both], unit);
    if (input.phase === 2 && guest.attended) {
      // another guest's case was ruled "did not come" (or not either way) and is not settled yet: settling it first
      // splits its held share among the attendees, so one claim then pays the higher share (claiming now would
      // need a second claim, and a second network fee, for the difference). A failed settle falls back to Claim.
      const open = input.openCases ?? 0;
      const lost = guest.ruledCase && (guest.ruledCase.ruling === 0 || guest.ruledCase.ruling === 2);
      const ways = (input.attendeeCount ?? 0) + open - 1;
      const settleError = errorFor("settle");
      if (lost && open > 0 && ways > 0 && guest.claimable > 0n && !settleError && !errorFor("claim")) {
        // the contract's split after the release: settling adds payoutShare / (attendees + cases still open after
        // it); sharePaid + claimable would count a refused (owed) payment twice. Unknown share: no figure.
        const rise = input.payoutShare !== undefined ? input.payoutShare / BigInt(ways) : undefined;
        const riseText = rise !== undefined ? `${owed(value + rise, unit)} ${unit ?? sym}` : undefined;
        // Claim stays the button: settling someone else's case first is advice, never a toll on the guest's money.
        // The case is named (with its page), and settling it is an inline option under it.
        const rc = guest.ruledCase!;
        return {
          ...moneyAction(
            "claim",
            "Ready to claim",
            value,
            [
              ruledLine(rc, { tone: "pri" }),
              {
                text: "",
                action: {
                  label: riseText ? `Settle it first to get ${riseText}` : "Settle it first to raise this",
                  id: "settle",
                },
              },
            ],
            unit,
          ),
          // just after a settle (or a release), the next ruled case takes the line under the success line
          afterSuccess: { text: "", action: { label: `Also settle ${ruledName(rc)}`, id: "settle" } },
        };
      }
      if (settleError)
        return moneyAction(
          "claim",
          "Ready to claim",
          value,
          [settleError, { text: "You can claim your payout now." }],
          unit,
        );
      // a share held for a Kleros case that was then split among the attendees raises every attendee's share
      const extra = input.heldSplit ?? 0n;
      const splits = Math.max(1, input.heldSplitCount ?? 1);
      const splitOnly = extra > 0n && guest.sharePaid > 0n && guest.claimable > 0n && guest.claimable <= extra;
      return moneyAction(
        "claim",
        "Ready to claim",
        value,
        splitOnly
          ? [
              { text: "Thanks for coming. You already have your share." },
              {
                text:
                  splits === 1
                    ? "This extra is a Kleros case's held share, split among attendees."
                    : `This extra is ${splits} Kleros cases' held shares, split among attendees.`,
                keep: true,
              },
              ...both,
            ]
          : extra > 0n && guest.sharePaid === 0n
            ? [
                { text: "Thanks for coming. Here is your payout." },
                {
                  text:
                    splits === 1
                      ? `It includes ${fmt(extra)} ${sym} from a split Kleros case share.`
                      : `It includes ${fmt(extra)} ${sym} from ${splits} split Kleros case shares.`,
                  keep: true,
                },
                ...both,
              ]
            : rising > 0
              ? // a share still held for a Kleros case can still raise the payout: claiming now needs a second claim
                [
                  ...(both.length ? [] : [{ text: "Thanks for coming. Here is your payout." }]),
                  {
                    text:
                      rising === 1
                        ? "A Kleros case may still raise this."
                        : `${rising} Kleros cases may still raise this.`,
                    keep: true as const,
                  },
                  ...both,
                ]
              : [{ text: "Thanks for coming. Here is your payout." }, ...both],
        unit,
      );
    }
    return moneyAction(
      "claim",
      "Ready to claim",
      value,
      [
        { text: eth ? "ETH from your challenge is ready to claim." : `${fmt(value)} ${sym} is ready to claim.` },
        ...both,
      ],
      unit,
    );
  }

  const paidLink = history?.paidTx ? txHref(explorer, history.paidTx) : undefined;
  const paidLine = (label: string): StatusLine[] => (paidLink ? [{ text: "", link: { label, href: paidLink } }] : []);
  // a closed-out guest keeps the proof of both money movements: the deposit, then the refund or payout
  const depositLink = history?.txHash ? txHref(explorer, history.txHash) : undefined;
  const challengeLink = history?.challengeTx ? txHref(explorer, history.challengeTx) : undefined;
  const proofLine = (payLabel?: string, withChallenge = false): StatusLine | undefined => {
    const deposit = depositLink ? { label: "Deposit", href: depositLink } : undefined;
    const pay =
      payLabel && paidLink
        ? { label: payLabel, href: paidLink }
        : withChallenge && challengeLink
          ? { label: "Challenge", href: challengeLink }
          : undefined;
    const first = deposit ?? pay;
    if (!first) return undefined;
    return { text: "Transactions", link: first, link2: deposit && pay ? pay : undefined };
  };

  const openCases = input.openCases ?? 0;
  const payoutProof = [proofLine("Payout") ?? paidLine("Payout transaction")[0]].filter((l): l is StatusLine => !!l);
  // the payout went to another address the guest chose (this wallet refused ETH): name that one, never this wallet
  const elsewhere =
    history?.paidTo && wallet.address && history.paidTo.toLowerCase() !== wallet.address.toLowerCase()
      ? shortWallet(history.paidTo)
      : undefined;
  // a Kleros case still holds a share: unless Kleros rules that guest came, part of it comes to the attendees
  // a case Kleros has ruled on still holds its share until someone settles it: anyone can, so the attendee can too
  const ruledOther = guest?.ruledCase;
  if (guest && input.phase === 2 && guest.attended && openCases > 0 && ruledOther) {
    const error = errorFor("settle");
    return switchOr({
      key: "resolve",
      label: rising > 0 ? "Paid so far" : "Paid out",
      amount: owed(guest.sharePaid),
      lines: error
        ? [error]
        : [
            ruledLine(ruledOther, { tone: "pri" }),
            ruledOther.ruling === 1
              ? { text: "It says they came: their share goes to them." }
              : { text: "Settling splits its share among attendees." },
          ],
      action: "settle",
      button: "Settle the ruling",
      disabled: input.busy,
      foot: "Anyone can settle it.",
      shake: error !== undefined,
    });
  }
  if (guest && input.phase === 2 && guest.attended && rising > 0)
    return readOnly(
      "paid-out",
      "Paid so far",
      [
        {
          text: elsewhere
            ? `Sent to ${elsewhere}. ${rising === 1 ? "A share is still held." : "Shares are still held."}`
            : rising === 1
              ? "A share is held for a Kleros case."
              : `Shares are held for ${rising} Kleros cases.`,
        },
        ...payoutProof,
      ],
      guest.sharePaid,
      undefined,
      rising === 1 ? "Waiting for a Kleros case" : "Waiting for Kleros cases",
    );
  if (guest && input.phase === 2 && guest.attended)
    return readOnly(
      "paid-out",
      "Paid out",
      [
        { text: elsewhere ? `Sent to ${elsewhere}, the address you chose.` : `Sent to ${me}. All done.` },
        ...payoutProof,
      ],
      guest.sharePaid,
      undefined,
      "Nothing left to do",
    );

  const challenge = guest?.challenge;
  const kleros = (id: bigint) => {
    const href = input.caseUrl?.(id);
    return href ? { label: "Kleros case", href } : undefined;
  };
  // evidence goes to the Dispute Resolver's case page; the court's page is the fallback
  const caseLink = (c: NonNullable<typeof challenge>) => {
    const ev = c.localDisputeID !== undefined ? input.evidenceUrl?.(c.localDisputeID) : undefined;
    return ev ? { label: "Case page", href: ev } : kleros(c.arbitratorDisputeID);
  };
  const appealOpen = (c: NonNullable<typeof challenge>) => !!c.appeal && c.appeal.end > 0;
  // in the appeal window the jurors have voted: say how, and what is left to do, in two lines
  const rulingText = (r: number) =>
    r === 1
      ? "Kleros jurors ruled you came."
      : r === 2
        ? "Kleros jurors ruled you did not come."
        : "Kleros jurors did not rule either way.";
  const disputedLines = (c: NonNullable<typeof challenge>): StatusLine[] => {
    const a = c.appeal;
    // the jurors have ruled and the ruling is final; it only has to be recorded on Kleros
    if (a?.final)
      return [
        { text: rulingText(a.ruling), tone: "pri", link: caseLink(c) },
        { text: "The ruling is final. Anyone can record it." },
      ];
    if (!a || a.end === 0)
      return [
        { text: "Kleros jurors are deciding.", tone: "pri", link: caseLink(c) },
        { text: "Send your evidence on the case page." },
      ];
    const ruling = rulingText(a.ruling);
    const now = input.chainNow ?? 0;
    const mine = appealDeadline(a, 1);
    const next: StatusLine =
      a.ruling === 1
        ? now <= a.loserEnd
          ? { text: `The organiser can appeal until ${timeText(a.loserEnd)}.` }
          : now <= a.end
            ? { text: `If appealed, pay ${ethText(a.costAttended)} ETH by ${timeText(a.end)} to keep it.` }
            : { text: "Appeals have closed. The ruling becomes final soon." }
        : now <= mine
          ? { text: `Appeal by ${timeText(mine)}: ${ethText(a.costAttended)} ETH.`, tone: "warn" }
          : now <= a.end
            ? { text: `Your time to appeal has ended. Final after ${timeText(a.end)}.` }
            : { text: "Appeals have closed. The ruling becomes final soon." };
    return [{ text: ruling, tone: "pri", link: caseLink(c) }, next];
  };
  const disputedFoot = (c: NonNullable<typeof challenge>) =>
    c.appeal?.final
      ? "Waiting for the ruling to be recorded"
      : appealOpen(c)
        ? (input.chainNow ?? 0) <= appealDeadline(c.appeal!, 1)
          ? "Appeal period"
          : "Waiting for the final ruling"
        : "Waiting for jurors";
  // Kleros has ruled but nobody has settled the case yet: anyone can, so the guest can too
  const ruledCase = (c: NonNullable<typeof challenge>): DepositView | undefined => {
    if (!c.isRuled || c.ruling === undefined || c.ruling > 2) return undefined;
    const error = errorFor("resolve");
    // ruled "did not come": nothing comes back to the guest. Settling is optional (anyone can), so it is an inline
    // link, never the card's main button, and the status says plainly that the deposit and the fee are lost
    if (c.ruling === 2)
      return switchOr({
        key: "resolve",
        label: "Kleros has ruled",
        // the deposit at stake, as the card showed while the case was with Kleros (never a big "0 ETH")
        amount: amt,
        unit: sym,
        lines: error
          ? [error]
          : [
              { text: "Kleros jurors ruled you did not come.", tone: "pri", link: caseLink(c) },
              { text: "Anyone can settle the case.", action: { label: "Settle it", id: "resolve" } },
            ],
        action: "none",
        button: LOST_BOTH,
        status: true,
        disabled: input.busy,
        foot: "Settling it sends nothing back to you.",
        shake: error !== undefined,
      });
    // the Kleros cost can rise between the challenge and the match: then only part of the fee comes back
    const back = resolveRefund(c);
    const fee = c.deposit ?? 0n;
    return switchOr({
      key: "resolve",
      label: "Kleros has ruled",
      amount: ethText(back),
      unit: "ETH",
      lines: error
        ? [error]
        : [
            {
              text: c.ruling === 1 ? "Kleros jurors ruled you came." : "Kleros jurors did not rule either way.",
              tone: "pri",
              link: caseLink(c),
            },
            {
              text:
                c.ruling !== 1
                  ? "Settle the ruling to end the challenge."
                  : input.phase === 2
                    ? "Join the list, then claim your share here."
                    : "Join the list to settle it and share the payouts.",
            },
          ],
      action: "resolve",
      button: c.ruling === 1 ? "Join the list" : "Settle the ruling",
      disabled: input.busy,
      foot:
        c.ruling !== 1
          ? "Half the remaining fee comes back."
          : back >= fee
            ? "Your Kleros fee comes back."
            : `${ethText(back)} of your ${ethText(fee)} ETH fee comes back.`,
      shake: error !== undefined,
    });
  };
  // with Kleros: a final ruling that is not recorded yet can be recorded by anyone, so the guest can too
  const withKleros = (c: NonNullable<typeof challenge>): DepositView => {
    const view = readOnly("disputed", "With Kleros", disputedLines(c), amount, undefined, disputedFoot(c));
    if (!c.appeal?.final || !input.canExecute) return view;
    const error = errorFor("execute");
    return switchOr({
      ...view,
      key: "execute",
      lines: error ? [error, ...view.lines.slice(0, 1)] : view.lines,
      action: "execute",
      button: "Record the ruling",
      disabled: input.busy,
      status: undefined,
      foot: "Then the case can be settled.",
      shake: error !== undefined,
    });
  };
  const ruled = challenge?.state === 3 && !guest?.attended;
  const refusedToRule = ruled && challenge?.ruling === 0;
  const ruledText = refusedToRule ? "Kleros jurors did not rule either way." : "Kleros jurors ruled you did not come.";
  // what a settled case cost the guest: no ruling returns half the fee left, so only the deposit is lost then
  const ruledLoss = refusedToRule ? "Deposit not returned" : LOST_BOTH;

  if (guest?.status === 1 && input.phase === 2 && !guest.attended && challenge?.state === 2)
    return ruledCase(challenge) ?? withKleros(challenge);

  if (guest?.status === 1 && input.phase === 2 && !guest.attended)
    return readOnly(
      "not-attended",
      "Not on the attendance list",
      [
        { text: ruled ? ruledText : "Your deposit went to the guests who came." },
        ...[proofLine(undefined, true)].filter((l): l is StatusLine => !!l),
      ],
      amount,
      undefined,
      ruled ? ruledLoss : "Nothing left to do",
    );

  if (guest?.status === 1 && input.phase === 1) {
    const windowOver =
      !!input.challengeEndsAt && input.chainNow !== undefined && input.chainNow > input.challengeEndsAt;
    if (guest.attended) {
      // anyone can release payouts once no challenge is still waiting for an answer
      // a ruled Kleros case first: settled before the release, its result counts in the split (anyone can settle)
      if (windowOver && input.release && !input.release.blocked && guest.ruledCase && openCases > 0) {
        const error = errorFor("settle");
        return switchOr({
          key: "resolve",
          label: "On the attendance list",
          amount: amt,
          lines: error
            ? [error]
            : [ruledLine(guest.ruledCase, { tone: "pri" }), { text: "Settle it first so it counts in the split." }],
          action: "settle",
          button: "Settle the ruling",
          disabled: input.busy,
          // settling is advice, not a rule: the release does not wait for it
          foot: "Anyone can also release payouts now.",
          shake: error !== undefined,
        });
      }
      if (windowOver && input.release && !input.release.blocked) {
        const error = errorFor("release");
        return switchOr({
          key: "release",
          label: "On the attendance list",
          amount: amt,
          lines: error
            ? [error]
            : [{ text: "Challenges have closed.", tone: "pri" }, { text: "Anyone can release payouts now." }],
          action: "release",
          button: "Release payouts",
          disabled: input.busy,
          foot: "Then claim your share here.",
          shake: error !== undefined,
        });
      }
      if (windowOver)
        return readOnly(
          "on-list",
          "On the attendance list",
          [{ text: "You are on the list.", tone: "pri" }, { text: waitingLine }],
          amount,
          undefined,
          "Waiting for payouts",
        );
      return readOnly(
        "on-list",
        "On the attendance list",
        [
          { text: "You are on the list.", tone: "pri" },
          {
            text: input.challengeEndsAt
              ? `Challenges close ${timeText(input.challengeEndsAt)}.`
              : "Payouts come once the list is final.",
          },
        ],
        amount,
        undefined,
        "Waiting for payouts",
      );
    }
    if (challenge?.state === 1) {
      const paid = challenge.deposit || input.challengeDeposit;
      // the organiser did not answer in time: the guest can settle it and join the list
      if (input.chainNow !== undefined && input.chainNow > challenge.matchEndsAt) {
        const error = errorFor("resolve");
        return switchOr({
          key: "resolve",
          label: "Challenge accepted",
          amount: ethText(paid ?? 0n),
          unit: "ETH",
          lines: error
            ? [error]
            : [
                { text: "The organiser did not answer in time.", tone: "pri" },
                { text: "Join now, or wait for payouts to add you." },
              ],
          action: "resolve",
          button: "Join the list",
          disabled: input.busy,
          foot: "Your Kleros fee comes back.",
          shake: error !== undefined,
        });
      }
      return readOnly(
        "challenged",
        "Challenge sent",
        [
          // the transaction that paid the fee, once the logs have it: the guest's proof of the challenge
          challengeLink
            ? {
                text: paid ? "You paid the Kleros fee" : "Challenge sent",
                tone: "pri",
                link: { label: "Transaction", href: challengeLink },
              }
            : {
                text: paid ? `You paid the ${ethText(paid)} ETH Kleros fee.` : "Challenge sent.",
                tone: "pri",
              },
          // the full time, so the guest can tell on the day itself; the card offers "Join the list" once it passes
          { text: `Answer expected by ${timeText(challenge.matchEndsAt)}.` },
        ],
        paid ?? amount,
        paid ? "ETH" : undefined,
        "Waiting for the organiser",
      );
    }
    if (challenge?.state === 2) return ruledCase(challenge) ?? withKleros(challenge);
    if (ruled)
      return readOnly(
        "not-attended",
        "Not on the attendance list",
        [{ text: ruledText }, ...[proofLine(undefined, true)].filter((l): l is StatusLine => !!l)],
        amount,
        undefined,
        ruledLoss,
      );
    if (!input.challengeEndsAt)
      return readOnly(
        "listing",
        "Attendance list",
        [
          {
            text: listDue ? `The organiser confirms who came by ${listDue}.` : "The organiser is confirming who came.",
          },
          input.organiser ? { text: "You can add yourself on the Attendance tab." } : { text: CHECK_LIST_LINE },
        ],
        amount,
        undefined,
        "Waiting for the list",
      );
    // never say the window has closed before the chain's time is known
    if (input.chainNow === undefined)
      return {
        ...readOnly("checking", "Refundable deposit", [{ text: "Loading the event…" }]),
        button: "Loading",
        glyph: "arc",
        status: false,
      };
    // the organiser left off their own list adds themselves for free: no Kleros fee to dispute their own list
    if (!windowOver && input.organiser)
      return {
        ...readOnly(
          "organiser",
          "Not on the attendance list",
          [
            { text: "You organise this event and are not on the list.", tone: "warn" },
            input.organiserAttendanceHref
              ? {
                  text: `Add yourself by ${timeText(input.challengeEndsAt)}`,
                  link: { label: "Attendance tab", href: input.organiserAttendanceHref },
                }
              : { text: `Add yourself on the Attendance tab by ${timeText(input.challengeEndsAt)}.` },
          ],
          amount,
          undefined,
          "Organiser's wallet",
        ),
      };
    // the contract refused the challenge as too late: the window has closed, whatever the last read said
    const challengeTooLate =
      moneySend?.status === "error" &&
      moneySend.action === "challenge" &&
      moneySend.errorKind === "refused" &&
      moneySend.errorName === "TooLate";
    if (challengeTooLate)
      return readOnly(
        "not-attended",
        "Not on the attendance list",
        [{ text: "Challenges have just closed.", tone: "err" }, { text: "Nothing was sent." }],
        amount,
        undefined,
        "Challenges closed",
      );
    // the last block before the close: a challenge sent now would land after it and fail
    if (!windowOver && input.chainNow + CLOSE_SLACK > input.challengeEndsAt)
      return readOnly(
        "challenge",
        "Kleros fee to challenge",
        [
          { text: "Challenges close in a few seconds.", tone: "warn" },
          { text: "A challenge sent now would arrive too late." },
        ],
        input.challengeDeposit ?? 0n,
        "ETH",
        "Challenges closing",
      );
    if (!windowOver) {
      const cost = input.challengeDeposit ?? 0n;
      const error = errorFor("challenge");
      // the wallet also pays the network fee; while that is unknown, only the Kleros fee is checked
      const need = cost + (input.challengeFee ?? 0n);
      const short = input.balance !== undefined && input.balance < need;
      return switchOr({
        key: "challenge",
        label: "Kleros fee to challenge",
        amount: ethText(cost),
        unit: "ETH",
        lines: error
          ? [error]
          : short
            ? [
                { text: `${ethText(input.balance!)} ETH available`, tone: "err", action: recheck },
                {
                  text:
                    input.challengeFee === undefined
                      ? `Add ETH by ${timeText(input.challengeEndsAt)}.`
                      : `${ethText(need)} ETH needed by ${timeText(input.challengeEndsAt)}.`,
                },
              ]
            : [
                // the contract's rule: left off and no challenge by the close, the deposit goes to those listed
                { text: "Left off? Challenge, or lose your deposit.", tone: "warn" },
                { text: `Challenges close ${timeText(input.challengeEndsAt)}.` },
              ],
        action: "challenge",
        button: short && !error ? "Not enough ETH" : "Challenge the list",
        disabled: input.busy || short || input.challengeDeposit === undefined,
        foot: "Disputed? Kleros jurors decide.",
        shake: error !== undefined,
      });
    }
    return readOnly(
      "not-attended",
      "Not on the attendance list",
      // the money's fate, said as soon as the window closes (not only once payouts are released)
      [{ text: "Your deposit goes to the guests who came." }, ...[proofLine()].filter((l): l is StatusLine => !!l)],
      amount,
      undefined,
      "Challenges have closed",
    );
  }

  // a turned-away wallet cannot deposit again: worth saying only while deposits are open (or the time is unknown);
  // on a cancelled event the card says that instead
  const turnedAwayRule =
    depositsOpen(input.phase, input.eventEnd, input.chainNow) || input.chainNow === undefined
      ? "This wallet cannot deposit again."
      : input.phase === 3
        ? "The organiser cancelled the event."
        : null;
  if (guest?.status === 2)
    return {
      key: "refunded",
      label: "Turned away",
      lines: [
        {
          text:
            history?.refundedAt !== undefined
              ? `The organiser returned your deposit on ${input.dayText(history.refundedAt)}.`
              : "The organiser returned your deposit in full.",
        },
        // the proof of the refund, as the organiser's record has it; without it, the rule takes the line
        ...(depositLink && paidLink
          ? [proofLine("Refund")!]
          : paidLink
            ? paidLine("Refund transaction")
            : turnedAwayRule
              ? [{ text: turnedAwayRule }]
              : []),
      ],
      action: "none",
      button: "Deposit returned",
      disabled: true,
      status: true,
      foot: paidLink ? turnedAwayRule : null,
    };
  if (guest?.status === 3)
    return readOnly(
      "withdrawn",
      "Deposit returned",
      [
        // only a cancelled event (phase 3) or a missed deadline (phase 0) returns a deposit this way
        { text: input.phase === 3 ? "The organiser cancelled the event." : "Attendance was not confirmed in time." },
        depositLink && paidLink
          ? {
              text: "Returned in full",
              link: { label: "Deposit", href: depositLink },
              link2: { label: "Refund", href: paidLink },
            }
          : paidLink
            ? { text: "Your deposit was returned in full", link: { label: "Refund transaction", href: paidLink } }
            : { text: "Your deposit was returned in full." },
      ],
      amount,
      undefined,
      "Nothing left to do",
    );

  if (connected && guest?.status === 1) {
    if (history?.txHash) {
      // the block time is read again when the logs refetch: the browser's own mined record keeps the date meanwhile
      const own =
        input.sent?.outcome === "mined" &&
        isDepositRecord(input.sent) &&
        input.sent.hash.toLowerCase() === history.txHash.toLowerCase();
      return done(history.txHash, history.at ?? (own ? Math.floor(input.sent!.at / 1000) : undefined));
    }
    // the browser's own record already names the mined deposit: no need to wait for the logs
    if (input.sent?.outcome === "mined" && isDepositRecord(input.sent))
      return done(input.sent.hash, Math.floor(input.sent.at / 1000));
    // the deposit is on-chain but its transaction is not known yet (or the receipt check has not caught up)
    if (history === undefined || (input.sent?.outcome === "pending" && isDepositRecord(input.sent)))
      return {
        ...readOnly("already", "Deposit sent", [
          { text: "Your deposit is in.", tone: "pri" },
          { text: "Finding your deposit link…" },
        ]),
        button: "Finding your link",
        glyph: "arc",
        status: false,
      };
    if (awaitingList)
      return {
        ...readOnly("already", "Deposit sent", awaitingLines),
        button: "Waiting for the list",
      };
    // the logs did not name the transaction: the wallet's own page still proves the deposit
    const walletLink = explorer ? `${explorer}/address/${wallet.address}` : wallet.address!;
    return {
      key: "already",
      label: "Deposit sent",
      lines: [
        { text: "Your deposit is in.", tone: "pri" },
        { text: explorer ? "Paste your wallet link in Luma." : "Paste your wallet address in Luma." },
      ],
      action: "copy",
      copy: walletLink,
      button: explorer ? "Copy wallet link" : "Copy wallet address",
      foot: null,
    };
  }

  if (send.status === "success" && send.hash && connected)
    // the browser's own record of this send, once mined, already dates it
    return done(
      send.hash,
      sent?.outcome === "mined" && sent.hash.toLowerCase() === send.hash.toLowerCase()
        ? Math.floor(sent.at / 1000)
        : undefined,
    );
  if (connected && sent?.outcome === "mined" && isDepositRecord(sent))
    return done(sent.hash, Math.floor(sent.at / 1000));
  // a mined record without call data cannot be told apart from a deposit until the contract answers
  if (connected && input.sent?.data === undefined && input.sent?.outcome === "mined" && guest === undefined)
    return {
      key: "earlier",
      label: "Refundable deposit",
      lines: [
        { text: "An earlier transaction went through.", tone: "pri" },
        { text: "Checking whether it was your deposit.", link: etherscan(input.sent.hash) },
      ],
      action: "none",
      button: "Checking",
      disabled: true,
      glyph: "arc",
      foot: depositFoot,
    };

  if (connected && send.status === "pending") {
    const record = sent?.outcome === "pending" && sent.at >= (send.startedAt ?? 0) ? sent : undefined;
    if (!record)
      return {
        key: "signing",
        label: "Sending",
        lines: [{ text: "Open your wallet to confirm the deposit.", tone: "pri" }],
        action: "none",
        button: "Confirm in your wallet",
        glyph: "ring",
        foot: depositFoot,
      };
    return pendingView(input, record.hash, input.wallNow - record.at);
  }

  if (connected && sent?.outcome === "pending") {
    // this visit's own deposit whose receipt wait timed out: still the same deposit, not an earlier one
    if (send.status === "error" && send.errorKind === "unconfirmed" && send.hash === sent.hash)
      return pendingView(input, sent.hash, input.wallNow - sent.at);
    return {
      key: "earlier",
      label: "Sending",
      lines: [
        {
          text: sent.data ? "An earlier deposit is still confirming." : "An earlier transaction is still confirming.",
          tone: "pri",
        },
        { text: `Sent ${agoText(input.wallNow - sent.at)} ago`, link: etherscan(sent.hash) },
      ],
      action: "none",
      button: "Confirming",
      glyph: "arc",
      foot: depositFoot,
    };
  }

  if (input.chainNow === undefined)
    return {
      ...readOnly("checking", "Refundable deposit", [{ text: "Loading the event…" }]),
      button: "Loading",
      glyph: "arc",
      status: false,
    };
  // never judge a connected wallet (no deposit, or deposits closed) before its record has loaded
  if (connected && input.guestUnknown)
    return {
      ...readOnly("checking", "Refundable deposit", [{ text: "Checking your deposit." }]),
      button: "Checking your deposit",
      glyph: "arc",
      status: false,
    };

  // the organiser's own wallet, with no deposit of its own: this is their event, not one to deposit in
  if (connected && input.organiser && !guest?.status)
    return {
      key: "organiser",
      label: "Your event",
      lines: [
        { text: organiserLine(input) },
        input.organiserHref
          ? { text: "", link: { label: "Manage it on the organiser page", href: input.organiserHref } }
          : { text: "Manage it on the organiser page." },
      ],
      action: "none",
      button: "Organiser's wallet",
      disabled: true,
      status: true,
      foot: null,
    };

  // a visitor without a wallet may have deposited before: the card is the page's only way to connect
  const connectFor = (
    key: "closed" | "full" | "closing",
    first: string,
    ask = "Deposited? Connect that wallet.",
  ): DepositView =>
    wallet.restoring
      ? {
          key,
          label: "Refundable deposit",
          lines: [{ text: "Checking your wallet." }],
          action: "none",
          button: "Checking your wallet",
          disabled: true,
          glyph: "arc",
          foot: null,
        }
      : wallet.status === "connecting"
        ? {
            key,
            label: "Refundable deposit",
            lines: [{ text: "Waiting for your wallet to connect.", tone: "pri" }],
            action: "none",
            button: "Approve in your wallet",
            glyph: "ring",
            foot: null,
          }
        : wallet.pickerFailed
          ? {
              key,
              label: "Refundable deposit",
              lines: [PICKER_FAILED],
              action: "connect",
              button: "Connect wallet",
              shake: true,
              foot: null,
            }
          : wallet.asked && !wallet.hasProvider
            ? {
                key,
                label: "Refundable deposit",
                lines: [
                  { text: "No wallet found in this browser." },
                  { text: "Choose a wallet app, or use its browser." },
                ],
                action: "connect",
                button: "Connect wallet",
                foot: null,
              }
            : {
                key,
                label: "Refundable deposit",
                lines: [{ text: first }, { text: ask }],
                action: "connect",
                button: "Connect wallet",
                foot: null,
              };

  // this wallet's own deposit that failed on chain (reverted: only the fee was spent) or was refused before it was
  // sent, once deposits have closed or the event has filled: the card still says so, with the transaction
  const lostSend = send.status === "error" && send.errorKind === "reverted";
  const refusedSend = send.status === "error" && send.errorKind === "refused";
  const sendFail = (
    base: Omit<DepositView, "label" | "lines" | "foot" | "shake">,
    lost: string,
    refusedWhy: string,
  ): DepositView | undefined => {
    if ((!lostSend && !refusedSend) || guest?.status) return undefined;
    const link = lostSend && "hash" in send && send.hash ? etherscan(send.hash) : undefined;
    return {
      ...base,
      label: lostSend ? "Deposit failed" : "Not sent",
      lines: [
        { text: lostSend ? lost : refusedWhy, tone: "err", link },
        { text: `Your ${amt} ${sym} stayed in your wallet.` },
      ],
      shake: true,
      foot: lostSend ? "Only the network fee was spent." : null,
    };
  };

  const ended = input.chainNow >= input.eventEnd;
  if (ended || input.phase !== 0) {
    const reason =
      input.phase === 3
        ? "The event was cancelled."
        : input.phase === 1
          ? input.challengeEndsAt && input.chainNow > input.challengeEndsAt
            ? waitingLine
            : "Challenges are open for guests left off."
          : input.phase === 2
            ? "Payouts have been released."
            : "The event has ended.";
    // once there is money to take, say which wallet: the one the deposit was paid from
    if (!connected)
      return connectFor(
        "closed",
        reason,
        input.phase === 2
          ? "Connect the wallet you deposited with to claim."
          : input.phase === 3
            ? "Connect the wallet you deposited with to withdraw."
            : undefined,
      );
    const closedBase = {
      key: "closed",
      action: "none",
      button: "Deposits closed",
      disabled: true,
      status: true,
    } as const;
    const failedNow =
      input.phase === 3
        ? sendFail(closedBase, "The event was cancelled.", "The event was cancelled.")
        : input.phase === 0
          ? sendFail(closedBase, "Too late: deposits closed.", "Deposits are closed.")
          : sendFail(closedBase, "Too late: deposits had closed.", "Deposits are closed.");
    if (failedNow) return failedNow;
    return {
      key: "closed",
      label: "Refundable deposit",
      // two lines fit: a wallet with no deposit gets the reason, then the fix
      lines: !guest?.status
        ? [{ text: reason }, { text: `No deposit from ${me}.`, tone: "warn" as const }]
        : [{ text: reason }],
      action: "none",
      button: "Deposits closed",
      disabled: true,
      status: true,
      foot: null,
    };
  }
  // the event's last block: a deposit sent now would land at or after the end and fail (the contract still takes
  // one until eventEnd; this only stops offering it when it cannot arrive in time)
  if (input.chainNow + CLOSE_SLACK >= input.eventEnd) {
    const first = "Deposits close in a few seconds.";
    if (!connected) return connectFor("closing", first);
    const closingBase = { key: "closing", action: "none", button: "Deposits closing", disabled: true } as const;
    const failedClosing = sendFail(closingBase, "Too late: deposits closed.", "Deposits have just closed.");
    if (failedClosing) return failedClosing;
    return {
      ...closingBase,
      label: "Refundable deposit",
      lines: [{ text: first, tone: "warn" }, { text: "A deposit sent now would arrive too late." }],
      foot: null,
    };
  }
  if (input.capacity && input.stakerCount !== undefined && input.stakerCount >= input.capacity) {
    const taken =
      input.capacity === 1
        ? "The only spot is taken."
        : input.capacity === 2
          ? "Both spots are taken."
          : `All ${input.capacity} spots are taken.`;
    if (!connected) return connectFor("full", taken);
    const canReject = input.eventStart === undefined || input.chainNow < input.eventStart;
    const failedFull = sendFail(
      { key: "full", action: "none", button: "Event full", disabled: true },
      "Too late: the event filled up.",
      "The event is full.",
    );
    if (failedFull) return failedFull;
    return {
      key: "full",
      label: "Refundable deposit",
      lines: canReject ? [{ text: taken }, { text: "A spot opens if a guest is turned away." }] : [{ text: taken }],
      action: "none",
      button: "Event full",
      disabled: true,
      foot: null,
    };
  }

  if (!connected) {
    if (wallet.restoring)
      return {
        key: "restoring",
        label: "Refundable deposit",
        lines: [{ text: "Checking your wallet." }],
        action: "none",
        button: "Checking your wallet",
        disabled: true,
        glyph: "arc",
        foot: depositFoot,
      };
    if (wallet.status === "connecting")
      return {
        key: "connect",
        label: "Refundable deposit",
        lines: [{ text: "Waiting for your wallet to connect.", tone: "pri" }],
        action: "none",
        button: "Approve in your wallet",
        glyph: "ring",
        foot: depositFoot,
      };
    // the wallet list did not load: nothing opened, so it is not "no wallet found"
    if (wallet.pickerFailed)
      return {
        key: "rest",
        label: "Refundable deposit",
        lines: [PICKER_FAILED],
        action: "connect",
        button: "Connect wallet",
        shake: true,
        foot: depositFoot,
      };
    // the picker closed without a wallet in this browser: point to WalletConnect or the wallet app's browser
    if (wallet.asked && !wallet.hasProvider)
      return {
        key: "nowallet",
        label: "Refundable deposit",
        lines: [{ text: "No wallet found in this browser." }, { text: "Choose a wallet app, or use its browser." }],
        action: "connect",
        button: "Connect wallet",
        foot: depositFoot,
      };
    return {
      key: "rest",
      label: "Refundable deposit",
      lines: [guestsLine(input.guests, input.capacity)],
      action: "connect",
      button: "Connect wallet",
      foot: depositFoot,
    };
  }

  if (!onChain) {
    if (wallet.needsChain)
      return {
        key: "addchain",
        label: "Refundable deposit",
        lines: [
          wallet.chainFailed
            ? { text: `Your wallet did not add ${chain.name}. Try again.`, tone: "err" }
            : { text: `${chain.name} is not in your wallet yet.`, tone: "warn" },
        ],
        action: "add-chain",
        button: wallet.addingChain ? "Confirm in your wallet" : `Add ${chain.name} to your wallet`,
        glyph: wallet.addingChain ? "ring" : undefined,
        disabled: wallet.addingChain || undefined,
        foot: depositFoot,
      };
    const theirs = wallet.chainId === undefined ? undefined : input.chainName?.(wallet.chainId);
    return {
      key: "wrongnet",
      label: "Refundable deposit",
      lines: [
        switchLine ?? {
          text: theirs ? `Your wallet is on ${theirs}.` : "Your wallet is on another network.",
          tone: "warn",
        },
        { text: `This event is on ${chain.name}.` },
      ],
      action: "switch",
      button: wallet.switching ? "Confirm in your wallet" : `Switch to ${chain.name}`,
      glyph: wallet.switching ? "ring" : undefined,
      disabled: wallet.switching || undefined,
      shake: switchLine !== undefined || undefined,
      foot: depositFoot,
    };
  }

  const failed = (spentFee: boolean, hash?: Hash): DepositView => ({
    key: "failed",
    label: "Not sent",
    lines: [
      { text: `Your ${amt} ${sym} stayed in your wallet.`, tone: "err" },
      {
        text: spentFee ? "Only the network fee was spent." : "Nothing was sent.",
        link: hash ? etherscan(hash) : undefined,
      },
    ],
    button: "Try again",
    shake: true,
    ...deposit,
  });
  // a refused deposit: say why in one short line; a refusal that cannot change ends the retry loop
  const refused = (name: string | undefined): DepositView => {
    const final: Record<string, [string, string]> = {
      EventFull: ["The event just filled up.", "Event full"],
      WasRejected: ["The organiser turned this wallet away.", "Deposit returned"],
      NotOpen: ["Deposits have just closed.", "Deposits closed"],
      TooLate: ["Deposits have just closed.", "Deposits closed"],
      AlreadyStaker: ["This wallet has already deposited.", "Already deposited"],
    };
    // a token the contract can never take: a fee on each transfer (WrongAmount), or a transfer refused although
    // the wallet holds and allows enough (TransferFailed); the guest can only tell the organiser
    const enough =
      input.tokenBalance !== undefined &&
      input.tokenBalance >= amount &&
      input.allowance !== undefined &&
      input.allowance >= amount;
    if (isToken) {
      final.WrongAmount = ["This token keeps a fee on each transfer.", "Cannot deposit"];
      if (enough) final.TransferFailed = ["This event's token refused the transfer.", "Cannot deposit"];
    }
    const hit = name ? final[name] : undefined;
    const tokenUnsure = isToken && name === "TransferFailed" && !hit;
    return {
      key: "failed",
      label: "Not sent",
      lines: [
        {
          text: hit ? hit[0] : tokenUnsure ? "The token refused the transfer." : "This deposit would fail.",
          tone: "err",
        },
        {
          text:
            isToken && hit && (name === "WrongAmount" || name === "TransferFailed")
              ? "Deposits cannot work. Tell the organiser."
              : tokenUnsure
                ? "Check your token balance and approval."
                : `Your ${amt} ${sym} stayed in your wallet.`,
        },
      ],
      shake: true,
      ...deposit,
      // a final refusal leaves nothing to give Luma
      foot: hit ? null : depositFoot,
      button: hit ? hit[1] : "Try again",
      disabled: hit ? true : input.busy,
    };
  };
  const dropped: DepositView = {
    key: "dropped",
    label: "Not sent",
    lines: [{ text: "The network dropped your transaction.", tone: "err" }, { text: "Nothing left your wallet." }],
    button: "Deposit again",
    ...deposit,
  };
  const replaced = (hash: Hash | undefined): DepositView => {
    const link = hash ? etherscan(hash) : undefined;
    return {
      key: "replaced",
      label: "Not sent",
      lines: [
        { text: "Your wallet replaced the transaction.", tone: "warn" },
        link ? { text: "Check before sending again.", link } : { text: "Check your wallet before sending again." },
      ],
      button: "Deposit again",
      ...deposit,
    };
  };

  let notice: StatusLine | undefined = errorFor("approve");
  if (send.status === "error") {
    switch (send.errorKind) {
      case "replaced":
        return replaced(send.hash);
      case "reverted":
        return failed(true, "hash" in send ? send.hash : undefined);
      case "refused": {
        const name = "errorName" in send ? send.errorName : undefined;
        // a token transfer refused for this wallet's own balance or allowance: those views below say what to do
        if (
          isToken &&
          name === "TransferFailed" &&
          ((input.tokenBalance !== undefined && input.tokenBalance < amount) ||
            (input.allowance !== undefined && input.allowance < amount))
        ) {
          notice = { text: "The token refused the transfer.", tone: "err" };
          break;
        }
        return refused(name);
      }
      case "unconfirmed":
        // once the record for this hash has settled, it decides (dropped, replaced or failed) below
        if (send.hash && sent?.hash === send.hash && sent.outcome !== "pending") break;
        return send.hash ? pendingView(input, send.hash, PENDING_STAGE_3_MS) : dropped;
      case "wallet":
        notice = { text: walletText(send.errorMessage), tone: "err" };
        break;
      default:
        notice = {
          text: (send.errorKind && SHORT_ERRORS[send.errorKind]) ?? send.errorMessage ?? "Nothing was sent. Try again.",
          tone: "err",
        };
    }
  }

  if (!notice && input.busy && input.busyElsewhere) {
    const href = input.busyElsewhere.hash ? txHref(explorer, input.busyElsewhere.hash) : undefined;
    notice = {
      text: input.busyElsewhere.hash
        ? "Wait: your other transaction is confirming."
        : "Wait: your wallet has another request open.",
      tone: "warn",
      link: href ? { label: "Etherscan", href } : undefined,
    };
  }

  if (sent?.outcome === "dropped") return dropped;
  if (sent?.outcome === "replaced") return replaced(sent.hash);
  if (sent?.outcome === "failed" && (send.status === "idle" || send.errorKind === "unconfirmed"))
    return failed(true, sent.hash);

  if (isToken) {
    if (input.tokenBalance !== undefined && input.tokenBalance < amount)
      return {
        key: "insufficient",
        label: "Refundable deposit",
        lines: [
          { text: `${fmt(input.tokenBalance)} ${sym} available`, tone: "err", action: recheck },
          { text: `${amt} ${sym} needed.` },
        ],
        action: "none",
        button: `Not enough ${sym}`,
        disabled: true,
        foot: depositFoot,
      };
    if (input.balance !== undefined && input.fee !== undefined && input.balance < input.fee)
      return {
        key: "insufficient",
        label: "Refundable deposit",
        lines: [
          { text: `${ethText(input.balance)} ETH available`, tone: "err", action: recheck },
          { text: `About ${ethText(input.fee).replace(/^≈/, "")} ETH needed for the network fee.` },
        ],
        action: "none",
        button: "Not enough ETH for the fee",
        disabled: true,
        foot: depositFoot,
      };
  } else {
    const needed = amount + (input.fee ?? 0n);
    if (input.balance !== undefined && input.balance < needed)
      return {
        key: "insufficient",
        label: "Refundable deposit",
        lines: [
          { text: `${ethText(input.balance)} ETH available`, tone: "err", action: recheck },
          {
            text:
              input.fee === undefined ? `${amt} ETH needed.` : `${ethText(needed)} ETH needed with the network fee.`,
          },
        ],
        action: "none",
        button: "Not enough ETH",
        disabled: true,
        foot: depositFoot,
      };
  }

  const shown = isToken ? input.tokenBalance : input.balance;
  const where = shown === undefined ? `From ${me}` : `From ${me} · ${fmt(shown)} ${sym}`;
  // a capped event keeps its spots-left count once a wallet connects ("2 deposits so far · 1 spot left.")
  const spotsLine = input.capacity && input.guests !== undefined ? guestsLine(input.guests, input.capacity) : undefined;
  // tokens keep their two lines: the count takes the step's place only for the last spot
  const lastSpot =
    !!input.capacity && input.guests !== undefined && input.capacity - input.guests === 1 ? spotsLine : undefined;

  if (isToken && (input.allowance === undefined || input.allowance < amount))
    return {
      key: "approve",
      label: "Refundable deposit",
      lines: notice
        ? [notice, { text: where }]
        : [lastSpot ?? { text: `Step 1 of 2: allow exactly ${amt} ${sym}.`, tone: "pri" }, { text: where }],
      action: "approve",
      button: `Allow ${amt} ${sym}`,
      disabled: input.busy || input.allowance === undefined,
      shake: notice !== undefined,
      foot: depositFoot,
    };

  return {
    key: "ready",
    label: "Refundable deposit",
    lines: notice
      ? [notice, { text: where }]
      : isToken
        ? [lastSpot ?? { text: `Step 2 of 2: send your ${amt} ${sym} deposit.`, tone: "pri" }, { text: where }]
        : spotsLine
          ? [spotsLine, { text: where }]
          : live
            ? [{ text: LIVE_LINE, tone: "warn" }, { text: where }]
            : [{ text: where }],
    button: "Deposit",
    shake: notice !== undefined,
    ...deposit,
  };
}

function pendingView(input: DepositInput, hash: Hash, waited: number): DepositView {
  const stage = waited < PENDING_STAGE_2_MS ? 1 : waited < PENDING_STAGE_3_MS ? 2 : 3;
  const href = txHref(input.explorer, hash);
  const lines: StatusLine[] =
    stage === 1
      ? [
          { text: `Confirming on ${input.chain.name} · ${waitText(waited)}`, tone: "pri" },
          { text: "Usually under a minute." },
        ]
      : stage === 2
        ? [{ text: `Still confirming · ${waitText(waited)}`, tone: "pri" }, { text: "Keep this page open." }]
        : [
            {
              text: `Still confirming · ${waitText(waited)}`,
              tone: "warn",
              link: href ? { label: "Etherscan", href } : undefined,
            },
            { text: "Do not send it again." },
          ];
  return {
    key: "pending",
    stage,
    label: "Sending",
    lines,
    action: "none",
    button: "Confirming",
    glyph: "arc",
    foot: isLive(input) ? LIVE_FOOT : DEFAULT_FOOT,
  };
}
