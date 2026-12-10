"use client";

import { useEffect, useRef, useState } from "react";

import { presenceEventAbi, presenceFactoryAbi } from "@kickback/contracts";
import { extractTxHash, normAddress } from "@kickback/core";
import { useQueryClient } from "@tanstack/react-query";
import {
  isAddressEqual,
  parseEventLogs,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type Address,
  type Hash,
} from "viem";
import { usePublicClient } from "wagmi";

import { DEFAULT_CHAIN_ID } from "@/config/chains";
import { PROTOCOL } from "@/config/protocol";

import { organiserKey } from "../hooks/useOrganiserEvent";
import type { WalletRecord } from "../model/record";
import type { GuestRow } from "../operations/read";

type Verdict = {
  tone: "ok" | "err" | "warn";
  title: string;
  text?: string;
  /** The paying wallet, shown in full so it can be compared with the Luma request. */
  wallet?: string;
} | null;

const COULD_NOT_CHECK: Verdict = {
  tone: "warn",
  title: "Could not check: try again",
  text: "The network did not answer.",
};

/** The full address, with the first 6 and last 4 characters stressed: what people compare by eye. */
function WalletText({ wallet }: { wallet: string }) {
  return (
    <span className="og-verdict-wallet">
      <b>{wallet.slice(0, 6)}</b>
      {wallet.slice(6, -4)}
      <b>{wallet.slice(-4)}</b>
    </span>
  );
}

/**
 * One paste from a Luma request (the verified wallet, or the transaction link) → is this a real
 * booking? For one guest at a time (a walk-in at the door); the Luma export match approves many at once, and its
 * Luma statuses say who is already approved, so nothing is tracked by hand.
 */
export function GuestCheck({
  contract,
  guests,
  nameOf,
  lumaOf,
  closed,
  ended,
  started,
  statusOf,
  recordOf,
  owner,
  me,
  refundOwed,
}: {
  contract: Address;
  guests: readonly GuestRow[];
  nameOf: (wallet: string) => string | undefined;
  /** The wallet's request status in the latest Luma export loaded here. */
  lumaOf?: (wallet: string) => "approved" | "pending" | "declined" | undefined;
  /** The event no longer takes approvals: cancelled, or the deadline to confirm who came was missed. */
  closed?: "cancelled" | "missed";
  /** The event has ended (or its list is closed, or it is paid out): nothing is left to approve on Luma. */
  ended?: boolean;
  /** The event has started (deposits still open): nobody can be turned away with a refund any more. */
  started?: boolean;
  /** The wallet's status as the guest list shows it ("Came", "Not on the list", "With Kleros"). */
  statusOf?: (wallet: string) => string | undefined;
  /** The wallet's transactions, from the event's record, to say how its refund left the event. */
  recordOf?: (wallet: string) => WalletRecord | undefined;
  /** The event's organiser and the connected wallet, to name who sent a refund. */
  owner?: Address;
  me?: Address;
  /** The contract still owes this turned-away or refunded wallet its refund: its wallet refused the push. */
  refundOwed?: (wallet: string) => boolean;
}) {
  const client = usePublicClient({ chainId: DEFAULT_CHAIN_ID });
  const queries = useQueryClient();
  const [text, setText] = useState("");
  // verdicts with no wallet are kept as they are; a wallet's verdict is worked out on each render, so a Luma
  // export loaded later, an approval from another tab or a disconnect shows at once
  const [fixed, setResult] = useState<Verdict>(null);
  const [checked, setChecked] = useState<{ wallet: string; viaTx: boolean; live?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef("");
  const input = useRef<HTMLInputElement>(null);

  // the overview's "Check a guest" lands here: ready for the first paste
  useEffect(() => {
    if (window.location.hash === "#check") {
      input.current?.scrollIntoView({ block: "center" });
      input.current?.focus({ preventScroll: true });
    }
  }, []);

  // true however the refund left (a claim, someone's send, a refused push kept owed), better when the record knows
  const refundText = (wallet: string) => {
    const rec = recordOf?.(wallet);
    const refunds = rec?.payments.filter((p) => p.kind === "refund") ?? [];
    const lastFailed = rec?.failed.filter((f) => f.kind === "refund").at(-1);
    const last = refunds.at(-1);
    if (refundOwed?.(wallet) || (lastFailed && (!last || last.block < lastFailed.block)))
      return "Their refund could not be sent to their wallet, so they can withdraw it on the guest page.";
    if (!last) return "Their full deposit was refunded.";
    if (last.via === "claimed") return "They withdrew their full deposit.";
    if (last.via === "sent" && last.sender) {
      if (me && isAddressEqual(last.sender, me) && owner && isAddressEqual(last.sender, owner))
        return "You sent their full deposit back.";
      if (owner && isAddressEqual(last.sender, owner)) return "The organiser sent their full deposit back.";
      if (isAddressEqual(last.sender, wallet as Address)) return "They withdrew their full deposit.";
      return `${last.sender.slice(0, 6)}…${last.sender.slice(-4)} sent their full deposit back.`;
    }
    return "Their full deposit was refunded.";
  };

  // the wallet refused its refund and has not withdrawn it yet
  const refundRefusedFor = (wallet: string) => {
    if (refundOwed?.(wallet)) return true;
    const rec = recordOf?.(wallet);
    const last = rec?.payments.filter((p) => p.kind === "refund").at(-1);
    const lastFailed = rec?.failed.filter((f) => f.kind === "refund").at(-1);
    return !!lastFailed && (!last || last.block < lastFailed.block);
  };

  /**
   * `live` is the wallet's status read from the contract at check time; `cached` is the refreshed list. A status
   * only moves forward (none, deposited, then turned away or refunded), so the later of the two readings wins.
   */
  const walletVerdict = (wallet: string, viaTx: boolean, live?: number): Verdict => {
    const cached = guests.find((g) => g.wallet.toLowerCase() === wallet.toLowerCase())?.status;
    const status = Math.max(live ?? 0, cached ?? 0);
    // once the event is over there is nothing to approve: the titles state the fact, not an instruction
    if (status === 0) {
      // approved on Luma with no deposit: their Luma registration still works, so it must be declined there (as the Luma match card says)
      if (!ended && lumaOf?.(wallet) === "approved")
        return {
          tone: "err",
          title: "No deposit: decline them on Luma",
          text: "The Luma export shows them as approved, so their Luma registration still works, but this wallet has not deposited.",
          wallet,
        };
      return {
        tone: "err",
        title: ended ? "No deposit" : "No deposit: do not approve",
        text: "This wallet did not deposit.",
        wallet,
      };
    }
    if (status === 2) {
      // turned away after being approved on Luma: their Luma registration still works, so it must be declined there
      const luma = lumaOf?.(wallet);
      if (!ended && luma === "approved")
        return {
          tone: "err",
          title: "Turned away: decline them on Luma",
          text: `The Luma export shows them as approved, so their Luma registration still works. ${refundText(wallet)}`,
          wallet,
        };
      return {
        tone: "err",
        title: ended ? "Turned away" : "Turned away: do not approve",
        text: refundText(wallet),
        wallet,
      };
    }
    if (status === 3)
      return {
        tone: "err",
        title: refundRefusedFor(wallet)
          ? ended
            ? "Refund refused"
            : "Refund refused: do not approve"
          : ended
            ? "Refunded"
            : "Refunded: do not approve",
        text: refundText(wallet),
        wallet,
      };
    if (closed)
      return {
        tone: "warn",
        title: closed === "cancelled" ? "Event cancelled: do not approve" : "Deadline missed: do not approve",
        text:
          closed === "cancelled"
            ? "This event is cancelled, so this guest can withdraw their full deposit on the guest page."
            : "Attendance was not confirmed in time, so this guest can withdraw their full deposit on the guest page.",
        wallet,
      };
    if (ended)
      return {
        tone: "warn",
        title: "Event over: no approval needed",
        text: `Status: ${statusOf?.(wallet) ?? "Deposited"}.`,
        wallet,
      };
    // the event's state wins: "already approved" means nothing once nothing can be approved
    if (lumaOf?.(wallet) === "approved")
      return {
        tone: "ok",
        title: "Deposit found: already approved on Luma",
        text: "Nothing to do. Do not approve a second request with this deposit.",
        wallet,
      };
    // after the start a reject reverts: turning them away would keep their deposit, so say how to give it back
    if (started)
      return {
        tone: "ok",
        title: "Deposit found: approve",
        text: `${viaTx ? "A link only proves that the wallet above deposited, not who sent it: approve only if it is the Ethereum address on their Luma request. " : ""}The event has started, so turning them away would no longer refund them. Approve them on Luma. If you cannot let them in, add them to the attendance list after the event, so their deposit comes back.`,
        wallet,
      };
    return {
      tone: "ok",
      title: "Deposit found: approve",
      // a pasted link only proves which wallet deposited: no turn-away advice, it could be someone else's wallet
      text: viaTx
        ? "A link only proves that the wallet above deposited, not who sent it: approve only if it is the Ethereum address on their Luma request."
        : "Approve their request on Luma. If you decline them, turn them away in All deposits before the start, so their deposit comes back.",
      wallet,
    };
  };

  // the deposit is read live: the cached list can be seconds behind a walk-in who just deposited
  const liveStatus = async (wallet: Address) =>
    client
      ? Number(
          await client.readContract({
            address: contract,
            abi: presenceEventAbi,
            functionName: "status",
            args: [wallet],
          }),
        )
      : undefined;

  /**
   * The live read failed. A deposit the list read a few seconds ago still counts (a status only moves forward), but a
   * wallet missing from it may have just deposited: say the check failed, never "no deposit".
   */
  const unchecked = (wallet: string) => {
    const cached = guests.find((g) => g.wallet.toLowerCase() === wallet.toLowerCase())?.status ?? 0;
    if (cached > 0) setChecked({ wallet, viaTx: false });
    else setResult(COULD_NOT_CHECK);
  };

  const check = async (value: string) => {
    latest.current = value;
    setResult(null);
    setChecked(null);
    const hash = extractTxHash(value);
    if (hash && client) {
      setBusy(true);
      try {
        const tx = await client.getTransaction({ hash: hash as Hash });
        if (latest.current !== value) return;
        if (tx.blockNumber === null)
          return setResult({
            tone: "warn",
            title: "Still confirming: check again in a minute",
            text: "The deposit was sent but is not on the blockchain yet.",
          });
        const receipt = await client.getTransactionReceipt({ hash: hash as Hash });
        if (latest.current !== value) return;
        if (receipt.status !== "success")
          return setResult({
            tone: "err",
            title: "Failed transaction: do not approve",
            text: "Nothing was deposited.",
          });
        // the depositor is in the event's own Deposited log: smart wallets and Safes send through another contract
        const stakers = [
          ...new Set(
            parseEventLogs({
              abi: presenceEventAbi,
              eventName: "Deposited",
              logs: receipt.logs.filter((l) => isAddressEqual(l.address, contract)),
            }).map((l) => l.args.staker),
          ),
        ];
        if (stakers.length === 0)
          return setResult({
            tone: "err",
            title: "Not a deposit: do not approve",
            text: "This transaction has no deposit to this event.",
          });
        if (stakers.length > 1)
          return setResult({
            tone: "warn",
            title: "Several deposits in one transaction",
            text: "Paste the Ethereum address from their Luma request instead.",
          });
        const staker = stakers[0]!;
        const status = await liveStatus(staker);
        if (latest.current !== value) return;
        setChecked({ wallet: staker, viaTx: true, live: status });
        void queries.invalidateQueries({ queryKey: organiserKey(contract), exact: true });
      } catch (e) {
        if (latest.current === value)
          setResult(
            e instanceof TransactionNotFoundError || e instanceof TransactionReceiptNotFoundError
              ? { tone: "err", title: "Not found: do not approve", text: "No such transaction on this network." }
              : COULD_NOT_CHECK,
          );
      } finally {
        if (latest.current === value) setBusy(false);
      }
      return;
    }
    setBusy(false);
    // a guest page link (or the event's own contract) is not a wallet: say so, instead of "did not deposit"
    const pagePath = value.match(/\/event(?:\/|\?(?:[^#]*&)?contract=)(0x[0-9a-fA-F]{40})/);
    const first = normAddress(value);
    if (pagePath)
      return setResult({
        tone: "warn",
        title: "Event link, not a deposit link",
        text: "This is an event link, not a deposit link. Ask the guest for the link from “Copy deposit link”, or paste the Ethereum address Luma verified.",
      });
    if (first && isAddressEqual(first as Address, contract))
      return setResult({
        tone: "warn",
        title: "Event contract, not a wallet",
        text: "This is the event's contract, not a guest's wallet. Ask the guest for the link from “Copy deposit link”, or paste the Ethereum address Luma verified.",
      });
    const wallet = first;
    if (wallet) {
      setBusy(true);
      try {
        // another event's contract (made by the same factory) is not a wallet either; read alongside the status, so a
        // slow or failed factory read never holds up a wallet check
        const [otherEvent, status] = await Promise.all([
          PROTOCOL && client
            ? client
                .readContract({
                  address: PROTOCOL.factory,
                  abi: presenceFactoryAbi,
                  functionName: "isEvent",
                  args: [wallet as Address],
                })
                .catch(() => false)
            : Promise.resolve(false),
          liveStatus(wallet as Address),
        ]);
        if (latest.current !== value) return;
        // no network to read from: never "no deposit" for a wallet that could not be checked
        if (status === undefined) return unchecked(wallet);
        if (otherEvent)
          return setResult({
            tone: "warn",
            title: "Another event's contract, not a wallet",
            text: "This is another Kickback event's contract, not a guest's wallet. Ask the guest for the link from “Copy deposit link”, or paste the Ethereum address Luma verified.",
          });
        setChecked({ wallet, viaTx: false, live: status });
        // the live read is ahead of the list (a deposit it does not have yet, or a status that moved on): read the
        // list again now, so it never says the guest is not there right under "Deposit found"
        const listed = guests.find((g) => g.wallet.toLowerCase() === wallet.toLowerCase())?.status ?? 0;
        if (status !== listed) void queries.invalidateQueries({ queryKey: organiserKey(contract), exact: true });
      } catch {
        if (latest.current === value) unchecked(wallet);
      } finally {
        if (latest.current === value) setBusy(false);
      }
      return;
    }
    if (value.trim()) setResult({ tone: "warn", title: "Paste a wallet address (0x…) or a deposit link" });
  };

  const take = (value: string) => {
    setText(value);
    void check(value);
  };

  const paste = async () => {
    try {
      const value = (await navigator.clipboard.readText()).trim();
      if (value) take(value);
    } catch {
      input.current?.focus();
    }
    input.current?.select();
  };

  const verdict = checked ? walletVerdict(checked.wallet, checked.viaTx, checked.live) : null;
  const result: Verdict = checked ? verdict : fixed;

  return (
    <section className="flex flex-col gap-2" id="check" data-testid="guest-check">
      <h2 className="og-h2">Check a guest</h2>
      <p className="og-lede">
        For one guest at a time, such as a walk-in at the door. To approve many at once, use Match all Luma requests
        above. Paste the Ethereum address Luma verified on the request (safest), or the deposit link the guest pasted.
        It is checked against this event&apos;s deposits on the blockchain, so a fake link fails, but a link only shows
        which wallet deposited, not who is holding it.
      </p>
      <div className="og-check-row">
        <input
          ref={input}
          className="og-input is-mono"
          placeholder="0x… or link"
          value={text}
          spellCheck={false}
          autoComplete="off"
          aria-label="Wallet address or deposit link"
          data-testid="guest-check-input"
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => take(e.currentTarget.value)}
        />
        <button type="button" className="og-paste" onClick={() => void paste()}>
          Paste
        </button>
      </div>
      {(busy || result) && (
        <div
          className="og-verdict"
          role="status"
          data-testid="guest-check-result"
          data-tone={busy ? "warn" : result?.tone}
        >
          <p className="og-verdict-title">
            {busy ? (extractTxHash(text) ? "Checking the transaction…" : "Checking the deposit…") : result?.title}
          </p>
          {!busy && result?.wallet && <WalletText wallet={result.wallet} />}
          {!busy && result?.text && (
            <p className="og-verdict-text">
              {/* the name is read now, not kept in the verdict: it disappears at once on Disconnect */}
              {(() => {
                const n = result.tone !== "err" && result.wallet ? nameOf(result.wallet)?.trim() : undefined;
                // a name that already ends a sentence ("Frank, Jr.") gets no second full stop
                return n ? `Luma name: ${n}${/[.!?…]$/.test(n) ? "" : "."} ` : "";
              })()}
              {result.text}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
