"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { presenceEventAbi } from "@kickback/contracts";
import { batches, BATCH_SIZE } from "@kickback/core";
import { useQueryClient } from "@tanstack/react-query";
import { formatUnits, getAddress, parseEventLogs } from "viem";
import { usePublicClient } from "wagmi";

import { GlassCard } from "@/components/ui/GlassCard";
import { GradientButton } from "@/components/ui/GradientButton";

import { CLOSE_SLACK, readBlockTimes } from "@/lib/web3/chain-time";

import { DEFAULT_CHAIN, DEFAULT_CHAIN_ID } from "@/config/chains";

import { GuestCheck } from "./GuestCheck";
import { LumaMatch } from "./LumaMatch";
import { Messages } from "./Messages";
import { ConfirmDialog } from "./parts";
import { useEventRecord } from "../hooks/useEventRecord";
import { useLumaBook } from "../hooks/useLumaBook";
import { useOrganiserEvent } from "../hooks/useOrganiserEvent";
import { guestStatus } from "../model/guestStatus";
import { heldShareNote, risingCases } from "../model/payout";
import {
  recordBlocks,
  recordCsv,
  recordTime,
  type EventRecord,
  type RecordCsvRow,
  type WalletRecord,
} from "../model/record";
import { gate } from "../model/shared";
import { exactAssetText, shortHex } from "../model/view";
import type { GuestRow, OrganiserState } from "../operations/read";
import { tx } from "../operations/tx";

/** Seconds before the start when turning guests away stops: about one block, so a send still lands in time. */
const TURN_AWAY_SLACK = CLOSE_SLACK;

/** Numbers the payments of one kind only when there are several: "Payout", or "Payout 1", "Payout 2". */
const numbered = (label: string, list: readonly { tx: string; block: bigint }[]) =>
  list.map((p, i) => ({ label: list.length > 1 ? `${label} ${i + 1}` : label, tx: p.tx, block: p.block }));

/**
 * The transactions behind one guest, in the order they happened (by block): their deposit, their challenge, being
 * put on the list, each payment by what it was for. Links in the same block keep the order below.
 */
export function txLinks(rec: WalletRecord | undefined) {
  if (!rec) return [];
  const links: { label: string; tx: string; block: bigint }[] = [];
  if (rec.deposit) links.push({ label: "Deposit", tx: rec.deposit.tx, block: rec.deposit.block });
  const c = rec.challenge;
  if (c) {
    links.push({ label: "Challenge", tx: c.tx, block: c.block });
    if (c.answer)
      links.push({
        label:
          c.answer.kind === "kleros"
            ? `Sent to Kleros (case ${c.answer.caseId})`
            : c.answer.kind === "added"
              ? "Added"
              : c.answer.kind === "unanswered"
                ? "Accepted (no answer in time)"
                : c.answer.kind === "joined"
                  ? "Joined the list (no answer in time)"
                  : "Accepted",
        tx: c.answer.tx,
        block: c.answer.block,
      });
    // the ruling recorded on Kleros (anyone can send it), before the case is settled
    if (c.ruled) links.push({ label: "Ruling recorded", tx: c.ruled.tx, block: c.ruled.block });
  }
  // put on the list by the organiser (not as a challenge's answer, which is linked above)
  const added = rec.added;
  if (added && added.how !== "challenge" && !links.some((l) => l.tx === added.tx))
    links.push({
      label: added.how === "saved" ? "Attendance saved" : added.how === "late" ? "Added to the list" : "Listed",
      tx: added.tx,
      block: added.block,
    });
  // a Kleros fee this wallet paid to send someone else's challenge to Kleros
  links.push(
    ...rec.klerosFees
      .filter((f) => !links.some((l) => l.tx === f.tx))
      .map((f) => ({ label: `Kleros fee (case ${f.caseId})`, tx: f.tx, block: f.block })),
  );
  // numbered in chain order before the sort, so "Payout 1" is the first payout
  links.push(
    ...numbered(
      "Refund",
      rec.payments.filter((p) => p.kind === "refund"),
    ),
  );
  // a push the wallet refused: the money stays claimable, and the transaction is still part of the record
  links.push(
    ...rec.failed.map((f) => ({
      label: f.kind === "refund" ? "Refund refused" : f.kind === "payout" ? "Payout refused" : "Payment refused",
      tx: f.tx,
      block: f.block,
    })),
  );
  // turned away: the refund in the same transaction links it, unless the wallet refused that refund
  const rejected = rec.rejected;
  if (rejected && !links.some((l) => l.tx.toLowerCase() === rejected.tx.toLowerCase()))
    links.push({ label: "Turned away", tx: rejected.tx, block: rejected.block });
  // a won (or split) case pays the challenge money back in its settle transaction: that link names both steps
  const settleTx = c?.resolved?.tx.toLowerCase();
  links.push(
    ...numbered(
      "Challenge money back",
      rec.payments.filter((p) => p.kind === "challenge"),
    ).map((l) => (settleTx && l.tx.toLowerCase() === settleTx ? { ...l, label: "Settled (challenge money back)" } : l)),
  );
  links.push(
    ...numbered(
      "Payout",
      rec.payments.filter((p) => p.kind === "payout"),
    ),
  );
  // the settlement and the held-share split, unless a payment above already links the same transaction
  if (c?.resolved && !links.some((l) => l.tx.toLowerCase() === settleTx))
    links.push({ label: "Settled", tx: c.resolved.tx, block: c.resolved.block });
  if (c?.heldSplit && !links.some((l) => l.tx === c.heldSplit!.tx))
    links.push({ label: "Share split", tx: c.heldSplit.tx, block: c.heldSplit.block });
  // a stable sort: links in one block keep the order they were added in
  return links
    .sort((a, b) => (a.block < b.block ? -1 : a.block > b.block ? 1 : 0))
    .map(({ label, tx }) => ({ label, tx }));
}

/** A file name from an event name in any script: letters, marks and digits kept, every other run one dash. */
export const recordFileName = (eventName: string) =>
  `${
    (eventName || "")
      .normalize("NFC")
      .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "event"
  }-record.csv`;

const guestsText = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

const sum = (list: readonly { amount: bigint }[]) => list.reduce((total, p) => total + p.amount, 0n);
const sameWallet = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export function GuestsScreen() {
  const event = useOrganiserEvent();
  const record = useEventRecord(event.address);
  const queryClient = useQueryClient();
  const client = usePublicClient({ chainId: DEFAULT_CHAIN_ID });
  const luma = useLumaBook(event.address, event.isOwner ? event.account : undefined, event.isOwner);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [search, setSearch] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const data = event.overview.data;
  const guests = useMemo(() => data?.guests ?? [], [data]);
  const booked = useMemo(() => guests.filter((g) => g.status === 1).map((g) => g.wallet), [guests]);
  // every guest who ever deposited, with their status (1 deposited, 2 turned away, 3 refunded), for the Luma match
  const statusByWallet = useMemo(
    () => new Map(guests.map((g) => [g.wallet.toLowerCase(), g.status] as const)),
    [guests],
  );
  // a search or a selection belongs to the wallet that made it: drop both on Disconnect or an account switch
  const accountKey = event.account?.toLowerCase();
  useEffect(() => {
    setTicked(new Set());
    setSearch("");
    setConfirm(false);
  }, [accountKey]);
  // a guest turned away from another tab or device leaves the selection as soon as the new list is read
  useEffect(() => {
    if (!data) return;
    setTicked((prev) => {
      const next = new Set([...prev].filter((w) => statusByWallet.get(w) === 1));
      return next.size === prev.size ? prev : next;
    });
  }, [data, statusByWallet]);
  // the status (15 s poll) and the transactions (30 s poll) are two reads: when the status changes (a claim, a
  // refund, a challenge), read the transactions again so no row says "paid" without its payout link for long
  const sig = data
    ? [
        [...data.sharePaid].join(),
        data.refused.join(),
        data.refundRefused.join(),
        data.turnedAwayOwed.join(),
        data.event.phase,
        data.event.stakerCount,
        data.guests.map((g) => `${g.status}${g.attended ? 1 : 0}${g.challenge?.state ?? ""}`).join(),
      ].join("|")
    : "";
  const lastSig = useRef<string | null>(null);
  const refetchRecord = record.refetch;
  useEffect(() => {
    if (!sig) return;
    if (lastSig.current !== null && lastSig.current !== sig) void refetchRecord();
    lastSig.current = sig;
  }, [sig, refetchRecord]);
  if (!data) return <p className="og-note">Loading the event…</p>;
  const info = data.event;
  // the guests already there when the organiser opened this tab: kept across a wallet switch and back
  const firstSeen = event.isOwner ? event.seenAtOpen(guests.map((g) => g.wallet)) : null;
  // the contract turns guests away only before the start (v2)
  // the chain's clock, re-read every block, so the controls go the moment the event starts
  const now = event.now ?? data.now;
  // a turn-away sent in the last block before the start lands after it and is refused: stop a block early
  const open = info.phase === 0 && now + TURN_AWAY_SLACK < info.eventStart;
  const canAct = event.isOwner && event.onChain && open && !event.busy;
  // walk-ins can deposit until the end, but nobody can be turned away once the event has started
  const live = info.phase === 0 && now >= info.eventStart && now < info.eventEnd;
  // deposits closed at the end; a posted list or a payout means the end has passed (the contract's own rule)
  const ended = info.phase !== 0 || now >= info.eventEnd;
  // a guest held a deposit when the event ended (kept, or refunded after a cancel or a missed deadline): with none,
  // there was nothing to confirm, so no deadline was missed (as phaseOf has it)
  const heldAtEnd = guests.some((g) => g.status === 1 || g.status === 3);
  const closed =
    info.phase === 3
      ? ("cancelled" as const)
      : info.phase === 0 && now > info.claimDeadline && heldAtEnd
        ? ("missed" as const)
        : undefined;
  const nothingHeld = info.phase === 0 && now >= info.eventEnd && !heldAtEnd;
  const chosen = guests.filter((g) => ticked.has(g.wallet.toLowerCase()) && g.status === 1);
  // one refund per wallet: a large selection is sent in batches, like the attendance list and the payouts
  const first = chosen.slice(0, BATCH_SIZE);
  const batched = batches(chosen, BATCH_SIZE).length > 1;
  const explorer = DEFAULT_CHAIN.blockExplorers?.default.url;
  const txUrl = (hash: string) => (explorer ? `${explorer}/tx/${hash}` : hash);
  const recOf = (wallet: string) => record.data?.wallets.get(wallet.toLowerCase());
  // after the release, each attendee's payment as the contract has it (not the logs, which load later)
  const refusedSet = new Set(data.refused.map((w) => w.toLowerCase()));
  const payOf = (wallet: string) =>
    info.phase === 2
      ? {
          sharePaid: data.sharePaid.get(wallet.toLowerCase()),
          payoutShare: info.payoutShare,
          refused: refusedSet.has(wallet.toLowerCase()),
          // only the cases that can still raise the share make it "paid so far"
          openCases: risingCases(info.openCases, data.challenges),
        }
      : undefined;
  // a turned-away or refunded guest whose wallet refused the refund: it waits for them on the guest page
  const owedSet = new Set([...data.turnedAwayOwed, ...data.refundRefused].map((w) => w.toLowerCase()));
  const statusOfRow = (g: GuestRow) =>
    guestStatus(g, info.phase, closed !== undefined, payOf(g.wallet), now, owedSet.has(g.wallet.toLowerCase()));
  // the record is built from a fresh read of both the status and the logs, in that order, so the logs are never
  // older than the status they explain
  const download = async () => {
    setDownloading(true);
    setDownloadError(false);
    try {
      const o = await event.overview.refetch();
      const rr = await record.refetch();
      if (o.isError || rr.isError || !o.data || !rr.data) {
        setDownloadError(true);
        return;
      }
      // every transaction's block time: a record kept for the accounts says when each payment happened
      let times: Map<bigint, number>;
      try {
        if (!client) throw new Error("No RPC");
        times = await readBlockTimes(queryClient, client, DEFAULT_CHAIN_ID, recordBlocks(rr.data));
      } catch {
        // never a file with some times silently missing
        setDownloadError(true);
        return;
      }
      saveRecord(o.data, rr.data, times);
    } finally {
      setDownloading(false);
    }
  };
  const saveRecord = (d: OrganiserState, r: EventRecord, times: Map<bigint, number>) => {
    const info = d.event;
    const timeAt = (block: bigint) => recordTime(times.get(block));
    // a transaction with its time: "Sun 29 Nov 2026, 18:55 GMT: https://…/tx/0x…"
    const txAt = (e: { tx: string; block: bigint }) => `${timeAt(e.block)}: ${txUrl(e.tx)}`;
    const guests = d.guests;
    const now = Math.max(d.now, event.now ?? 0);
    const heldAtEnd = guests.some((g) => g.status === 1 || g.status === 3);
    const missed = info.phase === 0 && now > info.claimDeadline && heldAtEnd;
    const closed = info.phase === 3 || missed;
    const refusedSet = new Set(d.refused.map((w) => w.toLowerCase()));
    const owedSet = new Set([...d.turnedAwayOwed, ...d.refundRefused].map((w) => w.toLowerCase()));
    const recOf = (wallet: string) => r.wallets.get(wallet.toLowerCase());
    const statusOfRow = (g: GuestRow) =>
      guestStatus(
        g,
        info.phase,
        closed,
        info.phase === 2
          ? {
              sharePaid: d.sharePaid.get(g.wallet.toLowerCase()),
              payoutShare: info.payoutShare,
              refused: refusedSet.has(g.wallet.toLowerCase()),
              openCases: risingCases(info.openCases, d.challenges),
            }
          : undefined,
        now,
        owedSet.has(g.wallet.toLowerCase()),
      );
    const splitAmong = (h: { attendees: bigint; openCases: bigint }) =>
      `${h.attendees} ${h.attendees === 1n ? "attendee" : "attendees"}${h.openCases > 0n ? ` and ${h.openCases} open ${h.openCases === 1n ? "case" : "cases"}` : ""}`;
    // the record is exact: every amount in full, never the rounded text of the screen
    // by the flag alone: challenge money is real ETH (18 decimals), whatever the event's token calls itself
    const exact = (units: bigint, eth = false) =>
      eth ? `${formatUnits(units, 18)} ETH` : `${formatUnits(units, info.decimals)} ${info.symbol}`;
    const isGuest = new Set(guests.map((g) => g.wallet.toLowerCase()));
    // the event may have been handed to another organiser: credit each step to the organiser at that time
    const handed = r.handovers.length > 0;
    const organiserThen = (then: string | undefined) => then ?? info.owner;
    const theOrganiser = (then: string | undefined) => {
      const o = organiserThen(then);
      return !handed
        ? "the organiser"
        : sameWallet(o, info.owner)
          ? `the organiser (${getAddress(o)})`
          : `the organiser at the time (${getAddress(o)})`;
    };
    const byOrganiser = (then: string | undefined) => {
      const t = theOrganiser(then);
      return `By ${t}`;
    };
    const who = (wallet: string | undefined, then?: string) =>
      sameWallet(wallet, organiserThen(then))
        ? theOrganiser(then)
        : wallet && isGuest.has(wallet.toLowerCase())
          ? "the guest"
          : wallet;
    const paymentCell = (p: WalletRecord["payments"][number], account: string, rec?: WalletRecord) => {
      const how =
        p.kind === "refund" && rec?.rejected && p.tx.toLowerCase() === rec.rejected.tx.toLowerCase()
          ? "refunded when the organiser turned them away"
          : p.kind === "refund" && p.via === "claimed"
            ? `withdrawn by ${who(account, p.organiserThen)}`
            : p.via === "claimed"
              ? `claimed by ${who(account, p.organiserThen)}`
              : p.via === "sent"
                ? `sent by ${who(p.sender, p.organiserThen) ?? "someone"}`
                : p.kind === "challenge"
                  ? "paid back by the contract"
                  : p.kind === "refund"
                    ? "refunded by the contract"
                    : "paid by the contract";
      return `${exact(p.amount, p.eth)} to ${p.to}, ${how} on ${timeAt(p.block)}: ${txUrl(p.tx)}`;
    };
    const money = (rec: WalletRecord | undefined, wallet: string) => {
      const refunds = rec?.payments.filter((p) => p.kind === "refund") ?? [];
      const payouts = rec?.payments.filter((p) => p.kind === "payout") ?? [];
      const back = rec?.payments.filter((p) => p.kind === "challenge") ?? [];
      return {
        refunded: refunds.length ? exact(sum(refunds)) : "",
        paid: payouts.length ? exact(sum(payouts)) : "",
        paymentTxs: [...refunds, ...payouts].map((p) => paymentCell(p, wallet, rec)).join(" | "),
        challengeBack: back.length ? `${formatUnits(sum(back), 18)} ETH` : "",
        challengeTxs: back.map((p) => paymentCell(p, wallet, rec)).join(" | "),
      };
    };
    const failedNotes = (rec: WalletRecord | undefined) =>
      (rec?.failed ?? []).map(
        (f) =>
          `A payment of ${exact(f.amount, f.eth)} was refused by the wallet on ${timeAt(f.block)} and kept claimable: ${txUrl(f.tx)}`,
      );
    const rows: RecordCsvRow[] = [...guests].map((g) => {
      const rec = recOf(g.wallet);
      const c = rec?.challenge;
      const base = statusOfRow(g).text;
      // the record can also tell a turned-away guest's refund that went through from one still claimable
      const status =
        g.status === 2 && !owedSet.has(g.wallet.toLowerCase())
          ? rec?.payments.some((p) => p.kind === "refund")
            ? "Turned away · refunded"
            : "Turned away · refund claimable"
          : base;
      const answer = c?.answer;
      // the guest row's own on-chain challenge: its answer time, and a Kleros ruling not settled yet
      const live = g.challenge;
      const lapsed = live?.state === 1 && now > live.matchEndsAt;
      const ruledLive = live?.state === 2 && live.isRuled === true && (live.ruling ?? 99) <= 2;
      // the jurors have ruled on Kleros (appeal open, appeal time over, or final) but it is not recorded yet
      const jurors =
        live?.state === 2 && live.isRuled !== true && live.appeal && (live.appeal.end > 0 || live.appeal.final)
          ? live.appeal
          : undefined;
      const word = (r: number | undefined) => (r === 1 ? "Came" : r === 2 ? "Did not come" : "Did not rule either way");
      const added = rec?.added && rec.added.how !== "challenge" ? rec.added : undefined;
      return {
        name: luma.nameOf(g.wallet),
        wallet: g.wallet,
        status,
        deposit: exact(info.depositAmount),
        depositTx: rec?.deposit ? txAt(rec.deposit) : undefined,
        // the transaction that put them on the list, however it happened (a save, an answer, the release, a settle)
        listedTx: rec?.added ? txAt(rec.added) : undefined,
        ...money(rec, g.wallet),
        challengeFee: c ? `${formatUnits(c.fee, 18)} ETH` : undefined,
        challengeTx: c ? txAt(c) : undefined,
        answer: !answer
          ? c
            ? lapsed
              ? "Not answered in time (added when payouts are released)"
              : "Not answered yet"
            : undefined
          : answer.kind === "added"
            ? "Added by the organiser"
            : answer.kind === "kleros"
              ? `Sent to Kleros (case ${answer.caseId}) by ${sameWallet(answer.matcher, organiserThen(answer.organiserThen)) ? theOrganiser(answer.organiserThen) : answer.matcher}`
              : answer.kind === "unanswered"
                ? "Not answered in time (added to the list when payouts were released)"
                : answer.kind === "joined"
                  ? !answer.by
                    ? "Not answered in time (added to the list)"
                    : sameWallet(answer.by, g.wallet)
                      ? "Not answered in time (joined the list themselves)"
                      : sameWallet(answer.by, organiserThen(answer.organiserThen))
                        ? `Not answered in time (added by ${theOrganiser(answer.organiserThen)})`
                        : `Not answered in time (added by ${getAddress(answer.by)})`
                  : "Accepted",
        answerTx: answer ? txAt(answer) : undefined,
        ruling: c?.resolved
          ? c.resolved.ruling === 1
            ? "Came"
            : c.resolved.ruling === 2
              ? "Did not come"
              : "Did not rule either way (fees split)"
          : answer?.kind === "kleros"
            ? ruledLive
              ? `${word(live.ruling)} (ruled, not settled yet)`
              : jurors
                ? `${word(jurors.ruling)} (jurors' ruling, ${
                    jurors.final
                      ? "final, not recorded on Kleros yet"
                      : now <= jurors.end
                        ? "appeal open"
                        : "appeal time ended, not final yet"
                  })`
                : "Not ruled yet"
            : undefined,
        // who recorded the ruling on Kleros, and when (anyone can: the organiser, the guest or a Kleros bot)
        rulingTx: c?.ruled
          ? `${txAt(c.ruled)}${
              !c.ruled.by
                ? ""
                : ` (sent by ${
                    sameWallet(c.ruled.by, g.wallet)
                      ? "the guest"
                      : sameWallet(c.ruled.by, organiserThen(answer?.organiserThen))
                        ? theOrganiser(answer?.organiserThen)
                        : getAddress(c.ruled.by)
                  })`
            }`
          : undefined,
        settledTx: c?.resolved ? txAt(c.resolved) : undefined,
        // the case's own match transaction, under the same header as on the matcher's row
        klerosTxs: answer?.kind === "kleros" ? txAt(answer) : undefined,
        notes: [
          ...(added?.how === "late" ? [`Added to the list after it was closed on ${txAt(added)}`] : []),
          ...failedNotes(rec),
          ...(c?.heldSplit
            ? [
                `Their held share was split among the ${splitAmong(c.heldSplit)} (${exact(c.heldSplit.each)} each) on ${timeAt(c.heldSplit.block)}, transaction ${txUrl(c.heldSplit.tx)}`,
              ]
            : []),
        ].join(" | "),
      };
    });
    // everyone else the event paid or who paid a Kleros fee: the matcher (often the organiser), any other wallet
    const others: RecordCsvRow[] = [...r.wallets.entries()]
      .filter(
        ([key, rec]) =>
          !isGuest.has(key) && (rec.payments.length > 0 || rec.klerosFees.length > 0 || rec.failed.length > 0),
      )
      .map(([key, rec]) => {
        const organiser = sameWallet(key, info.owner);
        // a wallet that organised the event before a handover
        const earlier =
          !organiser && handed && [r.firstOrganiser, ...r.handovers.map((h) => h.from)].some((o) => sameWallet(key, o));
        const n = rec.klerosFees.length;
        return {
          wallet: getAddress(key),
          status: n
            ? `Sent ${n} ${n === 1 ? "case" : "cases"} to Kleros${organiser ? " (organiser)" : earlier ? " (previous organiser)" : ""}`
            : organiser
              ? "Organiser"
              : earlier
                ? "Previous organiser"
                : "Other wallet",
          ...money(rec, key),
          klerosFee: n ? `${formatUnits(sum(rec.klerosFees), 18)} ETH` : undefined,
          klerosTxs: rec.klerosFees.map((f) => txAt(f)).join(" | "),
          notes: [
            ...rec.klerosFees.map(
              (f) =>
                `Paid the ${formatUnits(f.amount, 18)} ETH Kleros fee for ${f.staker} (case ${f.caseId}) on ${txAt(f)}`,
            ),
            ...failedNotes(rec),
          ].join(" | "),
        };
      });
    // anyone can release: name the wallet in full (closing the list and cancelling are the organiser's alone)
    const releasedBy = (w?: string) => {
      if (!w) return undefined;
      if (sameWallet(w, organiserThen(r.released?.organiserThen))) return theOrganiser(r.released?.organiserThen);
      if (!isGuest.has(w.toLowerCase())) return getAddress(w);
      const name = luma.nameOf(w);
      return `the guest ${name ? `${name} ` : ""}${getAddress(w)}`;
    };
    const raised = !!r.released && info.payoutShare !== r.released.share;
    const splits = [...r.wallets.entries()].filter(([, rec]) => rec.challenge?.heldSplit);
    const listedNames = (wallets: readonly string[]) => wallets.map((w) => luma.nameOf(w) || getAddress(w)).join(", ");
    const attendanceStep = (a: EventRecord["attendanceTxs"][number]) => ({
      label: a.how === "saved" ? "Attendance saved" : "Added to the list after it was closed",
      detail:
        a.how === "saved"
          ? `${byOrganiser(a.by)}; ${guestsText(a.wallets.length)}`
          : `${byOrganiser(a.by)}; ${listedNames(a.wallets)}`,
      tx: txUrl(a.tx),
      block: a.block,
    });
    type Step = { label: string; detail?: string; tx: string; block?: bigint; wallet?: string };
    // the file names the event it records: its contract (with its explorer link), name, deposit and dates
    const eventLink = explorer ? `${explorer}/address/${getAddress(info.contract)}` : getAddress(info.contract);
    const eventDetailText = [
      info.eventName || undefined,
      `deposit ${exact(info.depositAmount)}`,
      `${recordTime(Number(info.eventStart))} to ${recordTime(Number(info.eventEnd))}`,
      `confirm attendance by ${recordTime(Number(info.claimDeadline))}`,
      handed && r.firstOrganiser ? `for the organiser ${getAddress(r.firstOrganiser)}` : undefined,
    ]
      .filter(Boolean)
      .join("; ");
    const eventDetail = eventDetailText.charAt(0).toUpperCase() + eventDetailText.slice(1);
    const steps = (
      [
        r?.created
          ? {
              label: "Event created",
              wallet: eventLink,
              detail: eventDetail,
              tx: txUrl(r.created.tx),
              block: r.created.block,
            }
          : { label: "Event", wallet: eventLink, detail: eventDetail, tx: "" },
        // before the changes they led to: a same-block tie keeps the offer first in the stable sort below
        ...r.handoverOffers.map((o) => ({
          label: "Handover offered",
          detail: `From ${getAddress(o.from)} to ${getAddress(o.to)}; ${
            o.outcome === "accepted"
              ? "accepted"
              : o.outcome === "replaced"
                ? "replaced by a later offer, never accepted"
                : "not accepted yet"
          }`,
          tx: txUrl(o.tx),
          block: o.block,
        })),
        ...r.handovers.map((h) => ({
          label: "Organiser changed",
          detail: `From ${getAddress(h.from)} to ${getAddress(h.to)}`,
          tx: txUrl(h.tx),
          block: h.block,
        })),
        ...r.attendanceTxs.filter((a) => a.how === "saved").map(attendanceStep),
        r?.listClosed && {
          label: "Attendance list closed",
          detail: (() => {
            const n = r.attendanceTxs.find((a) => a.how === "closed")?.wallets.length;
            const by = byOrganiser(r.listClosed.by);
            return n ? `${by}; ${guestsText(n)} added in the same transaction` : by;
          })(),
          tx: txUrl(r.listClosed.tx),
          block: r.listClosed.block,
        },
        ...r.attendanceTxs.filter((a) => a.how === "late").map(attendanceStep),
        r?.released && {
          label: "Payouts released",
          detail: [
            raised
              ? `Share at release: ${exact(r.released.share)}`
              : `Each attendee's share: ${exact(r.released.share)}`,
            r.released.by && `released by ${releasedBy(r.released.by)}`,
          ]
            .filter(Boolean)
            .join("; "),
          tx: txUrl(r.released.tx),
          block: r.released.block,
        },
        ...splits.map(([key, rec]) => {
          const h = rec.challenge!.heldSplit!;
          const name = luma.nameOf(key);
          return {
            label: "Held share split",
            detail: `${name ? `${name} ` : ""}${getAddress(key)}: split among the ${splitAmong(h)}, ${exact(h.each)} each`,
            tx: txUrl(h.tx),
            block: h.block,
          };
        }),
        raised &&
          (() => {
            // the share can still rise while a Kleros case is open: it is final only once none is
            const rising = risingCases(info.openCases, d.challenges);
            const lastSplit = splits.length ? splits[splits.length - 1]![1].challenge!.heldSplit! : undefined;
            const splitText =
              splits.length === 1 ? "the held share was split" : `${splits.length} held shares were split`;
            return {
              label: rising > 0 ? "Share per attendee so far" : "Final share per attendee",
              detail:
                `Each attendee's share after ${splitText}: ${exact(info.payoutShare)}` +
                heldShareNote(info.openCases, d.challenges),
              tx: lastSplit ? txUrl(lastSplit.tx) : "",
              block: lastSplit?.block,
            };
          })(),
        r?.cancelled && {
          label: "Event cancelled",
          detail: byOrganiser(r.cancelled.by),
          tx: txUrl(r.cancelled.tx),
          block: r.cancelled.block,
        },
      ] as (Step | false | undefined | null | "")[]
    )
      .filter((step): step is Step => !!step)
      // in chain order (a stable sort: steps in one block keep the order above)
      .map((step, i) => ({ step, i }))
      .sort((a, b) => {
        const x = a.step.block ?? 0n;
        const y = b.step.block ?? 0n;
        return x < y ? -1 : x > y ? 1 : a.i - b.i;
      })
      .map(({ step: { label, detail, tx, block, wallet } }) => ({
        label,
        ...(wallet !== undefined ? { wallet } : {}),
        ...(detail !== undefined ? { detail } : {}),
        tx,
        ...(block !== undefined && tx ? { time: timeAt(block) } : {}),
      }));
    // a missed deadline emits no event on chain: the record says so itself, so its refunds are explained. Nothing
    // on chain can follow it in phase 0 (saving, closing and cancelling are refused after it), so it comes last.
    const allSteps = missed
      ? [
          ...steps,
          {
            label: "Attendance deadline missed",
            detail:
              "The organiser did not close the attendance list by the deadline, so every guest can withdraw their full deposit",
            tx: "",
            time: recordTime(Number(info.claimDeadline)),
          },
        ]
      : steps;
    // a UTF-8 byte-order mark first, so Excel reads names and the "·" in statuses as UTF-8, not Windows-1252
    const blob = new Blob(["\uFEFF", recordCsv([...rows, ...others], allSteps)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = recordFileName(info.eventName);
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const isNew = (wallet: string) => !!firstSeen && !firstSeen.has(wallet.toLowerCase());
  const q = search.trim().toLowerCase();
  // names and emails match without their accents: "diaz" finds "Díaz"
  const fold = (t: string) =>
    t
      .normalize("NFD")
      // invisible characters (zero-width, direction marks, joiners) never stop a match with what is shown
      .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/ß/g, "ss")
      .replace(/ø/g, "o")
      .replace(/ł/g, "l")
      .replace(/æ/g, "ae")
      .replace(/œ/g, "oe")
      .replace(/đ/g, "d")
      // a phone or Mac types curly apostrophes and quotes (smart punctuation): they match the straight ones
      .replace(/[\u2018\u2019\u201A\u201B\u2032\u02BC\u02BB\uFF07`\u00B4]/g, "'")
      .replace(/[\u201C\u201D\u201E\u201F\u2033\u00AB\u00BB\uFF02]/g, '"');
  const fq = fold(search.trim());
  const hex = q.startsWith("0x") ? q.slice(2) : q;
  // a wallet match needs 0x and at least one more hex character, or 4 hex characters on their own: a name such
  // as "CC" must not match every wallet with "cc" in it
  const walletQuery = /^[0-9a-f]+$/.test(hex) && (q.startsWith("0x") ? hex.length >= 1 : hex.length >= 4);
  const rows = [...guests].reverse().filter((g) => {
    if (!q) return true;
    const person = luma.names[g.wallet.toLowerCase()];
    const w = g.wallet.toLowerCase();
    return (
      (walletQuery && (q.startsWith("0x") ? w.startsWith(q) : w.slice(2).includes(hex))) ||
      !!(person && fold(person.name).includes(fq)) ||
      !!(person && fold(person.email).includes(fq))
    );
  });
  const lead = guests.length > 0 ? "Newest first. " : "";
  const fresh = guests.filter((g) => isNew(g.wallet)).length;
  const turnedAway = guests.filter((g) => g.status === 2).length;
  const refundsRefused = data.refundRefused.length;
  const refunded = guests.filter((g) => g.status === 3).length - refundsRefused;
  // a turn-away from this wallet still confirming (also after a wallet switch away and back, which remounts the tab)
  const turning = new Set(event.pending?.wallets.map((w) => w.toLowerCase()) ?? []);
  const toggle = (wallet: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(wallet.toLowerCase());
    else next.delete(wallet.toLowerCase());
    setTicked(next);
  };

  return (
    <div className="flex flex-col gap-5" data-testid="guests">
      <div className="flex flex-col gap-1">
        <h2 className="kb-h1">Guests</h2>
        <p className="og-lede" data-testid="guest-count">
          <b>{info.stakerCount}</b> {info.stakerCount === 1 ? "deposit" : "deposits"}
          {info.capacity ? ` of ${info.capacity} ${info.capacity === 1 ? "spot" : "spots"}` : ""}
          {turnedAway > 0 && ` · ${turnedAway} turned away`}
          {refunded > 0 && ` · ${refunded} refunded`}
          {refundsRefused > 0 && ` · ${refundsRefused} ${refundsRefused === 1 ? "refund" : "refunds"} refused`}
          {fresh > 0 && ` · ${fresh} new since you opened this page`}
        </p>
      </div>

      <GlassCard className="og-card">
        <GuestCheck
          contract={event.address}
          guests={guests}
          nameOf={luma.nameOf}
          lumaOf={luma.lumaOf}
          approvedAt={luma.approvedAt}
          check={luma.check}
          closed={closed}
          ended={ended}
          started={live}
          recordOf={recOf}
          owner={info.owner}
          me={event.account}
          refundOwed={(w) => owedSet.has(w.toLowerCase())}
          statusOf={(w) => {
            const g = guests.find((x) => x.wallet.toLowerCase() === w.toLowerCase());
            return g ? statusOfRow(g).text : undefined;
          }}
        />
      </GlassCard>
      {event.isOwner && (
        <GlassCard className="og-card">
          <LumaMatch
            contract={event.address}
            owner={event.isOwner ? event.account : undefined}
            approvedAt={luma.approvedAt}
            booked={booked}
            statuses={statusByWallet}
            closed={closed}
            onRows={luma.add}
            ended={ended}
            beforeEnd={now < info.eventEnd}
            canTurnAway={open}
            hasNames={Object.keys(luma.names).length > 0}
          />
        </GlassCard>
      )}

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="og-h2">All deposits</h2>
          <p className="og-lede">
            {open
              ? `${lead}Until the event starts, you can turn anyone away: they get their ${exactAssetText(info.depositAmount, info)} back in full and cannot deposit again.`
              : live
                ? `${lead}Guests can only be turned away before the event starts, so let in every walk-in who has deposited.`
                : info.phase === 0 && now < info.eventStart
                  ? `${lead}The event is about to start, so guests can no longer be turned away.`
                  : nothingHeld
                    ? guests.length === 0
                      ? "Nobody deposited before the event ended."
                      : `${lead}No guest had a deposit when the event ended, so there was nothing to confirm.`
                    : closed === "cancelled"
                      ? guests.length === 0
                        ? "The event was cancelled before anyone deposited."
                        : info.stakerCount + refundsRefused > 0
                          ? `${lead}The event was cancelled, so every guest who still has a deposit can withdraw it in full on the guest page.`
                          : `${lead}The event was cancelled and every deposit has been returned.`
                      : closed === "missed"
                        ? guests.length === 0
                          ? "Nobody deposited before the event ended."
                          : info.stakerCount + refundsRefused > 0
                            ? `${lead}Attendance was not confirmed in time, so every guest who still has a deposit can withdraw it in full on the guest page.`
                            : `${lead}Attendance was not confirmed in time, and every deposit has been returned.`
                        : guests.length === 0
                          ? "Nobody deposited before the event ended."
                          : `${lead}Guests could only be turned away before the event started.`}
          </p>
        </div>
        {guests.length > 0 && event.isOwner && !guests.some((g) => luma.nameOf(g.wallet)) && (
          <p className="og-note">Names appear once you load the Luma export above. They stay in this browser only.</p>
        )}
        <div className="og-actions">
          <GradientButton
            className="is-quiet"
            isDisabled={!record.data || downloading}
            isPending={downloading}
            onPress={() => void download()}
          >
            Download the record (CSV)
          </GradientButton>
          <span className="og-note" role={downloadError ? "alert" : undefined}>
            {downloadError
              ? "The transactions could not be read. Try again."
              : record.isError
                ? "The transactions could not be read. Reload to try again."
                : record.data
                  ? nothingHeld
                    ? guests.length > 0
                      ? "Every guest with their deposit and refund transactions."
                      : "The event's transactions."
                    : guests.length > 0
                      ? info.phase === 2
                        ? "Every guest with their deposit, refund, challenge and payout transactions."
                        : closed
                          ? info.stakerCount + refundsRefused === 0
                            ? "Every guest with their deposit and refund transactions."
                            : "Every guest with their transactions so far. Each refund is added as it happens."
                          : "Every guest with their transactions so far. Payouts are added once they are released."
                      : closed
                        ? "The event's transactions."
                        : "The event's transactions so far. Each guest's deposit, refund and payout transactions are added as they happen."
                  : "Reading the transactions…"}
          </span>
        </div>
        {guests.length > 0 && (
          <input
            className="og-input"
            type="search"
            placeholder={event.isOwner ? "Search name, email or wallet" : "Search wallet"}
            aria-label="Search guests"
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        )}
        {guests.length === 0 ? (
          <GlassCard className="og-card" data-testid="guests-empty">
            {ended ? (
              <h3 className="og-h2">No one deposited</h3>
            ) : (
              <>
                <h3 className="og-h2">No deposits yet</h3>
                <p className="og-lede">Guests appear here as soon as they deposit on the guest page.</p>
              </>
            )}
          </GlassCard>
        ) : (
          <div className="og-table is-guests" role="table" aria-label="Guests">
            <div className="og-thead" role="row">
              <span>Name</span>
              <span>Wallet</span>
              <span>Deposit</span>
              <span>Transactions</span>
              <span>Status</span>
              <span className="text-right">{open ? "Turn away" : ""}</span>
            </div>
            {rows.map((row) => {
              const name = luma.nameOf(row.wallet);
              return (
                <div
                  key={row.wallet}
                  className="og-row"
                  data-testid="guest-row"
                  data-wallet={row.wallet.toLowerCase()}
                  data-new={isNew(row.wallet) || undefined}
                >
                  <div className="og-row-main">
                    <span className="og-cell-person">
                      {name ? (
                        <span className="og-cell-name" title={name}>
                          {name}
                        </span>
                      ) : (
                        <span className="og-cell-noname" title="Load the Luma export above to see names">
                          —
                        </span>
                      )}
                    </span>
                    <span className="og-cell-wallet" title={row.wallet}>
                      <span className="og-mono">{shortHex(row.wallet)}</span>
                      {isNew(row.wallet) && <span className="og-new">New</span>}
                    </span>
                    <span className="og-cell-hide kb-num">{exactAssetText(info.depositAmount, info)}</span>
                    <span className="og-cell-txs" data-testid="guest-txs">
                      <span className="og-only-phone og-note">Transactions:</span>
                      {txLinks(recOf(row.wallet)).map((link) =>
                        explorer ? (
                          <a
                            key={link.tx + link.label}
                            className="kb-link"
                            href={txUrl(link.tx)}
                            target="_blank"
                            rel="noreferrer"
                            title={link.tx}
                          >
                            {link.label}
                          </a>
                        ) : (
                          <span key={link.tx + link.label} className="og-note og-mono" title={link.tx}>
                            {link.label}
                          </span>
                        ),
                      )}
                    </span>
                    {(() => {
                      const st = turning.has(row.wallet.toLowerCase())
                        ? { tone: "warn", text: "Turning away" }
                        : statusOfRow(row);
                      return (
                        <span className="og-cell-status">
                          <span className="og-dot" data-tone={st.tone} aria-hidden />
                          <span>{st.text}</span>
                        </span>
                      );
                    })()}
                    <span className="og-ticks">
                      {open && row.status === 1 && (
                        <label className="og-tick">
                          <input
                            type="checkbox"
                            checked={ticked.has(row.wallet.toLowerCase()) || turning.has(row.wallet.toLowerCase())}
                            disabled={!canAct || turning.has(row.wallet.toLowerCase())}
                            aria-label={`Turn away ${row.wallet}`}
                            onChange={(e) => toggle(row.wallet, e.currentTarget.checked)}
                          />
                          <span className="md:sr-only">Turn away</span>
                        </label>
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
            {rows.length === 0 && <p className="og-note py-3">No guest matches “{search}”.</p>}
          </div>
        )}
        {open && chosen.length > 0 && (
          <GlassCard className="og-selbar og-thumb">
            <span className="og-note" data-testid="selection">
              {chosen.length} selected
            </span>
            <div className="og-actions">
              <GradientButton className="is-quiet" onPress={() => setTicked(new Set())}>
                Clear
              </GradientButton>
              <GradientButton
                isDisabled={!canAct}
                isPending={event.running?.startsWith("Turn away")}
                glyph={event.running?.startsWith("Turn away") ? "arc" : undefined}
                onPress={() => setConfirm(true)}
              >
                {batched
                  ? `Turn away ${first.length} of ${guestsText(chosen.length)} · refund now`
                  : `Turn away ${guestsText(chosen.length)} · refund now`}
              </GradientButton>
            </div>
          </GlassCard>
        )}
        <Messages event={event} />
      </section>

      {confirm && (
        <ConfirmDialog
          isOpen
          // the event can start while the dialog is open: it stays, locked, and says nothing was sent
          gate={gate(
            open
              ? null
              : now < info.eventStart
                ? "The event is about to start, so guests can no longer be turned away. Nothing was sent."
                : "The event has started, so guests can no longer be turned away. Nothing was sent.",
          )}
          title={first.length === 1 ? "Turn a guest away" : `Turn ${first.length} guests away`}
          intro={`${first.length === 1 ? "They get" : "Each guest gets"} ${exactAssetText(info.depositAmount, info)} back now and cannot deposit for this event again.${
            batched
              ? ` This sends the first ${first.length} of ${chosen.length}. Send the rest after it is confirmed.`
              : ""
          }`}
          words={[]}
          figures={[
            { label: "Guests", value: String(first.length) },
            { label: "To refund", value: exactAssetText(info.depositAmount * BigInt(first.length), info) },
          ]}
          extra={
            // each guest on its own: the name (body font) above a short address that never breaks; the full
            // address is in the title
            <ul className="og-turn-list">
              {first.map((g) => {
                const name = luma.nameOf(g.wallet);
                return (
                  <li key={g.wallet} title={g.wallet}>
                    {name && (
                      <bdi className="og-cell-name" title={name}>
                        {name}
                      </bdi>
                    )}
                    <span className="og-mono og-nowrap">{shortHex(g.wallet)}</span>
                  </li>
                );
              })}
            </ul>
          }
          action={`Turn away ${guestsText(first.length)}`}
          busy={event.busy}
          error={null}
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            const wallets = first.map((g) => g.wallet);
            const left = chosen.length - wallets.length;
            // a guest already approved on Luma keeps a working Luma registration: say to decline them there
            const approved = wallets.filter(
              (w) =>
                luma.lumaOf(w) !== "declined" && (luma.approvedAt(w) !== undefined || luma.lumaOf(w) === "approved"),
            ).length;
            const lumaReminder =
              approved === 0
                ? ""
                : wallets.length === 1
                  ? " They were approved on Luma, so decline them there."
                  : approved === wallets.length
                    ? wallets.length === 2
                      ? " Both were approved on Luma, so decline them there."
                      : ` All ${approved} were approved on Luma, so decline them there.`
                    : approved === 1
                      ? " 1 of them was approved on Luma, so decline them there."
                      : ` ${approved} of them were approved on Luma, so decline them there.`;
            setConfirm(false);
            // the ticks stay until the refund is confirmed: a cancel in the wallet keeps the selection
            event.run(
              `Turn away ${wallets.length}`,
              () => tx.reject(info.contract, wallets),
              (receipt) => {
                // a wallet that refuses the refund (PaymentFailed) keeps it claimable on the guest page
                const mine = new Set(wallets.map((w) => w.toLowerCase()));
                const refused = new Set(
                  parseEventLogs({ abi: presenceEventAbi, eventName: "PaymentFailed", logs: receipt.logs })
                    .filter((l) => l.address.toLowerCase() === info.contract.toLowerCase())
                    .map((l) => l.args.account.toLowerCase())
                    .filter((a) => mine.has(a)),
                );
                const n = wallets.length;
                const paid = n - refused.size;
                const head =
                  paid === n
                    ? `${guestsText(n)} turned away and refunded.`
                    : paid === 0
                      ? `${guestsText(n)} turned away.`
                      : `${guestsText(n)} turned away; ${paid} refunded.`;
                const refusedText =
                  refused.size === 0
                    ? ""
                    : refused.size === 1
                      ? ` ${n === 1 ? "Their" : "1 guest's"} wallet refused the refund, so ${exactAssetText(info.depositAmount, info)} is kept for them on the guest page, where they can send it to another address.`
                      : ` ${refused.size} guests' wallets refused their refunds; these are kept for them on the guest page, where they can send them to another address.`;
                return `${head}${refusedText}${lumaReminder}${left > 0 ? ` Send the next ${Math.min(BATCH_SIZE, left)}.` : ""}`;
              },
              () =>
                setTicked((prev) => {
                  const next = new Set(prev);
                  wallets.forEach((w) => next.delete(w.toLowerCase()));
                  return next;
                }),
              {
                TooLate: "The event has started, so guests can no longer be turned away. Nothing was sent.",
                // the page was behind the chain (another tab or device turned them away first)
                NotAStaker:
                  wallets.length === 1
                    ? `${luma.nameOf(wallets[0]!) ? `\u2068${luma.nameOf(wallets[0]!)}\u2069` : shortHex(wallets[0]!)} was already turned away and refunded, perhaps from another tab or device. Nothing was sent. The list below updates once that refund is confirmed.`
                    : "One of these guests was already turned away and refunded, perhaps from another tab or device. Nothing was sent. The list below updates once that refund is confirmed; then check the selection and send again.",
              },
              { pending: `Turning away ${guestsText(wallets.length)}… Waiting for confirmation.`, wallets },
            );
          }}
        />
      )}
    </div>
  );
}
