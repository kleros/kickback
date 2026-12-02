"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { presenceEventAbi, presenceFactoryAbi } from "@kickback/contracts";
import {
  eventConfig,
  LUMA_URL,
  lumaLinkProblem,
  MAX_LEAD_TIME,
  MAX_SETTLEMENT_WINDOW,
  MIN_SETTLEMENT_WINDOW,
  withHttps,
} from "@kickback/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAccount } from "@wagmi/core";
import { Button } from "react-aria-components";
import {
  erc20Abi,
  formatEther,
  formatUnits,
  getAbiItem,
  isAddress,
  maxUint256,
  parseEventLogs,
  parseUnits,
  isAddressEqual,
  type Address,
  type Hash,
  type TransactionReceipt,
} from "viem";
import { useAccount, usePublicClient } from "wagmi";

import { EventDetailsView } from "@/components/EventDetailsView";
import { GlassCard } from "@/components/ui/GlassCard";
import { ConnectWallet } from "@/components/wallet/ConnectWallet";

import { isShowableTime, joinDateRange, zonedDateText } from "@/utils/time";

import { lumaBasics, publicLuma, useLumaDetails } from "@/lib/useLumaDetails";
import { useChainTime } from "@/lib/web3/chain-time";
import { isSendBusy, sentTxStore, useSend, useSendHolder, useSentTx } from "@/lib/web3/send";
import { useRestoringWallet } from "@/lib/web3/useRestoringWallet";
import { wagmiConfig } from "@/lib/web3/wagmi";

import { DEFAULT_CHAIN, DEFAULT_CHAIN_ID } from "@/config/chains";
import { paths } from "@/config/paths";
import { PROTOCOL } from "@/config/protocol";

import { ErrorLine, Primary, TxLink } from "./parts";
import { earlierCreate } from "../model/createEarlier";
import { lumaFill } from "../model/lumaFill";
import { gate } from "../model/shared";
import { browserZone, eventZone, wallClockExists, zonedUnix, zoneLabel, zoneList } from "../model/zone";
import { tx } from "../operations/tx";

/** "2026-11-24T18:00" in the browser's zone, for a datetime-local input. */
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/**
 * A Luma link as it is stored: lower-case scheme and host, no ?query (an invite token must never go on chain) and
 * no #fragment; anything unparsable is left as typed.
 */
function normaliseLuma(raw: string): string {
  const t = raw.trim();
  try {
    const u = new URL(t);
    if (u.protocol !== "https:") return t;
    u.hash = "";
    u.search = "";
    u.host = u.host.toLowerCase();
    return u.toString();
  } catch {
    return t;
  }
}

/** A week from now at 18:00 on the device's clock, for 4 hours: set in the browser only, after the first render. */
function defaultDates(now = new Date()) {
  const start = new Date(now.getTime() + 7 * 86_400_000);
  start.setHours(18, 0, 0, 0);
  const end = new Date(start.getTime() + 4 * 3_600_000);
  return { start: local(start), end: local(end) };
}

/** Tabs, line breaks and other invisible control characters (the contract refuses them in a name). */
// eslint-disable-next-line no-control-regex -- control characters are exactly what is matched
const CONTROL_CHARS = /[\u0000-\u001f\u007f]+/g;

/** A thousands separator ("1,000", "12,500"): never read as a decimal comma, which could be off by 1000 times. */
const THOUSANDS = /^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/;

function initialForm() {
  return {
    name: "",
    url: "",
    asset: "ETH",
    token: "",
    deposit: "0.01",
    // the dates depend on the device's clock: empty on the server and in the first render, so both match
    start: "",
    end: "",
    // set to the device's zone once in the browser (the server would render its own)
    zone: "UTC",
    deadlineDays: "7",
    capacity: "",
    // "1" once the organiser has set the dates or the zone (Luma then leaves them as they are); "luma" while Luma's
    datesTyped: "",
    // the name as Luma gave it, so a different Luma link may replace it while the organiser has not edited it
    nameFromLuma: "",
  };
}
type Form = ReturnType<typeof initialForm>;

/** The Luma link the preview reads, waiting until typing pauses (400 ms), or null while it is not a Luma page. */
function useTypedLuma(raw: string): string | null {
  const [settled, setSettled] = useState(raw);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(raw), 400);
    return () => clearTimeout(timer);
  }, [raw]);
  const url = normaliseLuma(withHttps(settled));
  return LUMA_URL.test(url) ? url : null;
}

/** Name, decimals and symbol of an ERC-20, read when the organiser pastes its address. */
function useToken(address: string) {
  const client = usePublicClient({ chainId: DEFAULT_CHAIN_ID });
  return useQuery({
    queryKey: ["token", DEFAULT_CHAIN_ID, address.toLowerCase()],
    enabled: !!client && isAddress(address),
    retry: false,
    queryFn: async () => {
      const t = { address: address as Address, abi: erc20Abi } as const;
      const [symbol, decimals] = await Promise.all([
        client!.readContract({ ...t, functionName: "symbol" }),
        client!.readContract({ ...t, functionName: "decimals" }),
      ]);
      return { symbol, decimals };
    },
  });
}

/** Kleros's fee a guest pays to challenge the list now, read from the factory's implementation. */
function useChallengeFee() {
  const client = usePublicClient({ chainId: DEFAULT_CHAIN_ID });
  return useQuery({
    queryKey: ["challenge-fee", DEFAULT_CHAIN_ID, PROTOCOL?.factory],
    enabled: !!client && !!PROTOCOL,
    staleTime: 60_000,
    queryFn: async () => {
      const implementation = await client!.readContract({
        address: PROTOCOL!.factory,
        abi: presenceFactoryAbi,
        functionName: "implementation",
      });
      return client!.readContract({ address: implementation, abi: presenceEventAbi, functionName: "challengeDeposit" });
    },
  });
}

function Field({
  label,
  hint,
  full,
  children,
}: {
  label: string;
  hint?: string;
  full?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={full ? "og-field is-full" : "og-field"}>
      <span className="og-label">{label}</span>
      {children}
      {hint && <span className="og-note">{hint}</span>}
    </label>
  );
}

export function CreateScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { address, chainId } = useAccount();
  // wagmi is restoring a saved session: no Connect prompt yet
  const restoring = useRestoringWallet();
  // a message belongs to the wallet that sent it: drop it on Disconnect or an account switch
  const accountKey = address?.toLowerCase();
  // the form belongs to the wallet that typed it, like the messages: one draft per wallet, in memory only (never
  // stored, so nothing one wallet typed survives a reload for another). A switch to another wallet, or Disconnect,
  // deliberately shows a fresh form: another wallet is never offered one press to re-create someone else's event.
  // Switching back finds the wallet's own draft again.
  const draftKey = accountKey ?? "none";
  // a fresh form: the device's zone and default dates once in the browser (the server renders its own)
  const [fresh, setFresh] = useState<Form>(() => initialForm());
  const [drafts, setDrafts] = useState<Record<string, Form>>({});
  const form = drafts[draftKey] ?? fresh;
  const setForm = (next: (f: Form) => Form) => setDrafts((d) => ({ ...d, [draftKey]: next(d[draftKey] ?? fresh) }));
  // what was typed while no wallet was connected goes to the wallet that connects next (typing first, then
  // connecting, or a session being restored); a switch from one wallet to another never copies a draft
  const lastKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    const before = lastKey.current;
    lastKey.current = accountKey;
    if (!accountKey || before !== undefined) return;
    setDrafts((d) => {
      if (!d.none || d[accountKey]) return d;
      const { none, ...rest } = d;
      return { ...rest, [accountKey]: none };
    });
  }, [accountKey]);
  // the server renders in its own zone and on its own clock: take the device's once in the browser
  const [deviceZone, setDeviceZone] = useState("UTC");
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const zone = browserZone();
    setDeviceZone(zone);
    setMounted(true);
    setFresh((f) => ({ ...f, zone, ...defaultDates() }));
    // never over anything already typed
    setDrafts((d) =>
      Object.fromEntries(
        Object.entries(d).map(([k, f]) => [k, { ...f, zone, ...(f.start || f.end ? {} : defaultDates()) }]),
      ),
    );
  }, []);
  const [error, setError] = useState<{ text: string; at: number } | null>(null);
  // "now" for the form's checks: the later of the device's clock and the chain's (a device a few minutes slow
  // would otherwise let through an end time the chain refuses); re-rendered on every block
  const chainTime = useChainTime(DEFAULT_CHAIN_ID).data;
  const nowSec = Math.max(Math.floor(Date.now() / 1000), chainTime?.now ?? 0);
  // this visit's creates, one per wallet that sent one (a create belongs to the wallet that sent it, like every
  // send): its hash once the wallet gave it ("Waiting for confirmation (0x…)"), and whether it is confirmed
  const [creates, setCreates] = useState<Record<string, { hash?: Hash; created?: boolean }>>({});
  const mineCreate = accountKey ? creates[accountKey] : undefined;
  const mineSent = mineCreate?.hash ?? null;
  // the connected wallet's create, sent from this visit and not confirmed yet
  const minePending = !!mineCreate && !mineCreate.created;
  useEffect(() => {
    setError(null);
  }, [accountKey]);
  const tokenAddress = form.token.trim();
  const token = useToken(form.asset === "token" ? tokenAddress : "");
  // what is wrong with the token address, said the same way under the field and under the Create button
  const fullAddress = /^0x[0-9a-fA-F]{40}$/.test(tokenAddress);
  const tokenProblem =
    form.asset !== "token"
      ? undefined
      : !tokenAddress
        ? "Paste the token's contract address."
        : !fullAddress
          ? "Paste the token's full contract address (0x followed by 40 characters)."
          : !isAddress(tokenAddress)
            ? "This address has a typo (its capital letters do not match). Copy the token's contract address again."
            : token.isError
              ? `This address is not a token on ${DEFAULT_CHAIN.name}. Paste the token's contract address.`
              : !token.data
                ? "Wait for the token's name to load."
                : token.data.symbol.trim().toUpperCase() === "ETH"
                  ? "This token calls itself ETH but is not ETH. Pick ETH above to take real ETH."
                  : undefined;
  const fee = useChallengeFee().data;
  // recorded, so a reload while the create confirms still knows about it (and does not offer a second create)
  const send = useSend({ record: true });
  const factory = PROTOCOL?.factory;
  const sent = useSentTx(factory);
  const client = usePublicClient({ chainId: DEFAULT_CHAIN_ID });
  // set once the connected wallet's create is confirmed: the button stays locked until the page has navigated
  const created = !!mineCreate?.created;
  const mineHash = mineCreate?.hash;
  // a create sent before a reload, in another tab, or while another wallet was connected: not the one this
  // wallet has under way here
  const earlier =
    sent.data && !minePending && !created && (!mineHash || sent.data.record.hash !== mineHash) && address
      ? sent.data
      : undefined;
  // a pending create always locks the button (a second one would be a duplicate event); only the notices age out
  const earlierState = earlierCreate(earlier, Date.now());
  const earlierPending = earlierState.pending;
  const earlierStale = earlierState.stale;
  const earlierMined = earlierState.mined;
  // this wallet's send from another page (an event's tab, left while it confirms): the button waits for it
  const holder = useSendHolder(address);
  const busyElsewhere = !!holder && !minePending && !created && !earlierPending;
  const earlierFailed = earlierState.failed;
  const earlierEvent = useQuery({
    queryKey: ["create-receipt", DEFAULT_CHAIN_ID, earlierMined],
    enabled: !!client && !!earlierMined,
    staleTime: Infinity,
    queryFn: async () => {
      const receipt = await client!.getTransactionReceipt({ hash: earlierMined as Hash });
      const [log] = parseEventLogs({ abi: presenceFactoryAbi, eventName: "EventCreated", logs: receipt.logs });
      return log?.args.eventContract ?? null;
    },
  });
  const earlierContract = earlierEvent.data;
  useEffect(() => {
    if (!earlierContract) return;
    void queryClient.invalidateQueries({ queryKey: ["organise", "mine"] });
    // a create confirmed while the page was reloading: its zone goes to the event it created
    if (address) eventZone.settle(DEFAULT_CHAIN_ID, address, earlierContract);
  }, [earlierContract, queryClient, address]);
  // the notice shows once: kept here for this visit (per wallet, so switching away and back still finds it), and
  // the stored record is forgotten as soon as its receipt was read, so a later visit (a reload, a bookmark, a new
  // tab) starts clean. A failed read keeps the record, so the next visit can try again.
  const [minedNotice, setMinedNotice] = useState<Record<string, Address>>({});
  useEffect(() => {
    if (!factory || !address || !earlierMined || earlierEvent.isPending) return;
    const contract = earlierEvent.data;
    if (contract) setMinedNotice((m) => ({ ...m, [address.toLowerCase()]: contract }));
    if (earlierEvent.isSuccess) sentTxStore.forget(DEFAULT_CHAIN_ID, factory, address, earlierMined as Hash);
  }, [factory, address, earlierMined, earlierEvent.isPending, earlierEvent.isSuccess, earlierEvent.data]);
  // a Safe's or smart account's create waits in its own queue, where its hash may never show on chain: the factory's
  // EventCreated log for this organiser (an indexed topic) since the block it was sent at settles it
  const queuedFrom =
    earlierPending && earlier?.record.contractAccount && earlier.record.fromBlock !== undefined
      ? earlier.record.fromBlock
      : undefined;
  const queuedEvent = useQuery({
    queryKey: ["create-queued", DEFAULT_CHAIN_ID, factory, address, queuedFrom],
    enabled: !!client && !!factory && !!address && queuedFrom !== undefined,
    refetchInterval: 15_000,
    queryFn: async () => {
      const logs = await client!.getLogs({
        address: factory!,
        event: getAbiItem({ abi: presenceFactoryAbi, name: "EventCreated" }),
        args: { organiser: address! },
        fromBlock: BigInt(queuedFrom!),
        toBlock: "latest",
      });
      return logs[0]?.args.eventContract ?? null;
    },
  });
  const queuedContract = queuedEvent.data;
  useEffect(() => {
    if (!queuedContract || !factory || !address || !earlier) return;
    setMinedNotice((m) => ({ ...m, [address.toLowerCase()]: queuedContract }));
    void queryClient.invalidateQueries({ queryKey: ["organise", "mine"] });
    eventZone.settle(DEFAULT_CHAIN_ID, address, queuedContract);
    sentTxStore.forget(DEFAULT_CHAIN_ID, factory, address, earlier.record.hash);
    void sent.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per found event
  }, [queuedContract]);
  const noticeContract = accountKey ? minedNotice[accountKey] : undefined;
  const set = (key: keyof Form) => (e: { currentTarget: { value: string } }) => {
    const value = e.currentTarget.value;
    setForm((f) => ({ ...f, [key]: value }));
  };
  // the dates and zone, once set by the organiser, are theirs: Luma no longer changes them
  const setDate = (key: "start" | "end" | "zone") => (e: { currentTarget: { value: string } }) => {
    const value = e.currentTarget.value;
    setForm((f) => ({ ...f, [key]: value, datesTyped: "1" }));
  };
  // the event's details from Luma: the guest page preview (public events), and the name and times for the form
  const lumaLink = useTypedLuma(form.url);
  const lumaQuery = useLumaDetails(lumaLink);
  const basics = lumaBasics(lumaQuery.data);
  const fill = basics && mounted ? lumaFill(form, basics, zoneList(form.zone)) : null;
  const [filled, setFilled] = useState<string | null>(null);
  useEffect(() => setFilled(null), [lumaLink]);
  // a pasted Luma link fills the form once, at once: the organiser does not type again what Luma already has, and a
  // field they clear afterwards stays clear
  const filledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!basics || !mounted || !lumaLink || filledFor.current === lumaLink) return;
    filledFor.current = lumaLink;
    if (!fill) return;
    setForm((f) => ({ ...f, ...fill }));
    const parts = [fill.name && "name", fill.start && "dates", fill.zone && "time zone"].filter(Boolean) as string[];
    const what = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
    // dates Luma gave in a zone this browser does not know are in the form's zone: say which
    const label = fill.start ? zoneLabel(form.zone, zonedUnix(fill.start, form.zone) || 0) : "";
    const zoneText =
      form.zone === "UTC" ? "UTC" : form.zone.startsWith("Etc/") ? label : `${form.zone.replace(/_/g, " ")}, ${label}`;
    const zoneNote = fill.start && !fill.zone ? ` The dates are in your chosen time zone (${zoneText}).` : "";
    setFilled(
      `The ${what} ${parts.length > 1 || fill.start ? "were" : "was"} filled from Luma.${zoneNote} You can change ${
        parts.length > 1 || fill.start ? "them" : "it"
      }.`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when Luma's answer gives something new to fill
  }, [basics, mounted, lumaLink]);

  const asset = form.asset === "ETH" ? { symbol: "ETH", decimals: 18 } : token.data ? token.data : null;
  // many phone keyboards type a decimal comma: "0,01"; a thousands separator ("1,000") is refused instead
  const rawDeposit = form.deposit.trim();
  const thousands = THOUSANDS.test(rawDeposit);
  // ".5" (a phone's number pad) is 0.5 and "1." is 1: comma first, then the leading dot, then the trailing one
  const deposit = rawDeposit.replace(",", ".").replace(/^\./, "0.").replace(/\.$/, "");
  const [minDays, maxDays] = [MIN_SETTLEMENT_WINDOW / 86_400, MAX_SETTLEMENT_WINDOW / 86_400];

  // the reasons follow the order of the fields on the form: name, Luma link, deposit, dates, days, capacity
  const build = () => {
    // the name alone, by the same rules as the final check (every other value here is a valid placeholder)
    const t = nowSec;
    eventConfig({
      name: form.name,
      url: "",
      depositAmount: 1n,
      eventStart: t + 60,
      eventEnd: t + 120,
      claimDeadline: t + 120 + MIN_SETTLEMENT_WINDOW,
      capacity: 0,
    });
    // the link is stored on-chain for good: check and store the cleaned one (lower-case host, no query or #fragment)
    // a link typed without https:// (or with http://) is completed first; the query is still reported below
    const typed = withHttps(form.url);
    const lumaProblem = lumaLinkProblem(typed);
    if (lumaProblem?.kind === "manage" || lumaProblem?.kind === "other") throw new Error(lumaProblem.text);
    const url = normaliseLuma(typed);
    if (!LUMA_URL.test(url)) throw new Error("Paste the event's Luma link, such as https://luma.com/abc123.");
    if (thousands)
      throw new Error(
        "Write the deposit without a thousands separator, such as 1000, or use a dot for decimals, such as 1.5.",
      );
    if (!/^\d+(\.\d+)?$/.test(deposit)) throw new Error("Enter the deposit as a number, such as 0.01 or 25.");
    if (!asset || tokenProblem) throw new Error(tokenProblem ?? "Paste the token's contract address.");
    // parseUnits would round extra decimals silently, and the deposit cannot change once the event exists
    const places = (deposit.split(".")[1] ?? "").length;
    if (places > asset.decimals)
      throw new Error(
        asset.decimals === 0
          ? `Enter the deposit as a whole number: ${asset.symbol} has no decimal places.`
          : `Enter the deposit with at most ${asset.decimals} decimal places: that is the most ${asset.symbol} allows.`,
      );
    // more than the contract can store: encoding it would fail, so say so here
    const units = parseUnits(deposit, asset.decimals);
    if (units > maxUint256) throw new Error("This deposit is too large. Enter a smaller amount.");
    const start = zonedUnix(form.start, form.zone);
    const end = zonedUnix(form.end, form.zone);
    if (!Number.isFinite(start) || !(start > 0)) throw new Error("Enter a start date and time.");
    if (!Number.isFinite(end) || !(end > 0)) throw new Error("Enter an end date and time.");
    // a time skipped when the clocks go forward would be moved an hour later without a word
    const zoneText = form.zone.replace(/_/g, " ");
    if (!wallClockExists(form.start, form.zone))
      throw new Error(
        `The start time does not exist in ${zoneText}: the clocks go forward that night. Pick another time.`,
      );
    if (!wallClockExists(form.end, form.zone))
      throw new Error(
        `The end time does not exist in ${zoneText}: the clocks go forward that night. Pick another time.`,
      );
    if (!(end > start)) throw new Error("The event must end after it starts.");
    // a minute of margin: the transaction is mined after it is signed
    if (!(end > nowSec + 60)) throw new Error("The event's end time has already passed.");
    if (!(end <= nowSec + MAX_LEAD_TIME)) throw new Error("The event must end within 2 years.");
    const days = Number(form.deadlineDays);
    if (!Number.isInteger(days) || days < minDays || days > maxDays)
      throw new Error(`Enter a whole number of days from ${minDays} to ${maxDays}.`);
    const capText = form.capacity.trim();
    if (capText && !/^\d+$/.test(capText))
      throw new Error("Enter the capacity as a whole number, such as 100, or leave it empty for no limit.");
    const capacity = capText ? Number(capText) : 0;
    if (capText && capacity === 0) throw new Error("Enter a capacity of at least 1, or leave it empty for no limit.");
    return eventConfig(
      {
        name: form.name,
        url,
        token: form.asset === "ETH" ? undefined : (tokenAddress as Address),
        depositAmount: units,
        eventStart: start,
        eventEnd: end,
        claimDeadline: end + days * 86_400,
        capacity,
      },
      nowSec,
    );
  };
  // an invite token or another query is dropped before the link goes on chain: say so, with the link stored
  const typedUrl = withHttps(form.url);
  const lumaCheck = form.url.trim() ? lumaLinkProblem(typedUrl) : null;
  // completed with https:// (and nothing else wrong with it): say so, with the link stored
  const schemeAdded = !!form.url.trim() && typedUrl !== form.url.trim() && !lumaCheck;
  const lumaNote =
    lumaCheck?.kind === "token" || lumaCheck?.kind === "query"
      ? lumaCheck.text
      : schemeAdded
        ? "The link has been completed with https://."
        : null;
  let check: string | null = null;
  try {
    build();
  } catch (e) {
    check = (e as Error).message;
  }
  const reason = !PROTOCOL
    ? "Events cannot be created on this network yet."
    : !address
      ? restoring
        ? "Checking your wallet."
        : "Connect the wallet that will organise the event."
      : chainId !== DEFAULT_CHAIN_ID
        ? `Switch your wallet to ${DEFAULT_CHAIN.name}.`
        : earlierPending
          ? "Wait for the event you already created to confirm."
          : busyElsewhere
            ? "Wait for your other transaction to confirm."
            : check;
  const plainDeposit = !thousands && /^\d+(\.\d+)?$/.test(deposit);
  // the amount as it will be stored, once it is a valid number for this asset (so parseUnits never rounds)
  const depositUnits =
    plainDeposit && asset && (deposit.split(".")[1] ?? "").length <= asset.decimals
      ? parseUnits(deposit, asset.decimals)
      : undefined;
  // only an amount that can be created: above zero and storable
  const depositShown =
    asset && depositUnits !== undefined && depositUnits > 0n && depositUnits <= maxUint256
      ? `Guests will deposit ${formatUnits(depositUnits, asset.decimals)} ${asset.symbol}.`
      : undefined;
  const feeHint =
    fee === undefined
      ? undefined
      : form.asset === "ETH" && plainDeposit && parseUnits(deposit, 18) > 0n && parseUnits(deposit, 18) < fee
        ? `A guest you leave off can challenge by paying the Kleros fee, currently ${formatEther(fee)} ETH. To send their case to Kleros, you pay the same fee, and you lose it if the jurors side with the guest, so mark everyone who came.`
        : `A guest you leave off can challenge by paying the Kleros fee, currently ${formatEther(fee)} ETH.`;
  const zoneName = form.zone.replace(/_/g, " ");
  /** The picked time in the event's zone: "Thu 3 Dec 2026, 18:00 GMT" (each visitor sees it in their own zone). */
  const shown = (value: string) => {
    const unix = zonedUnix(value, form.zone);
    return Number.isFinite(unix) && isShowableTime(unix) && wallClockExists(value, form.zone)
      ? zonedDateText(unix, form.zone)
      : "";
  };
  const startUnix = zonedUnix(form.start, form.zone);
  const startPassed = Number.isFinite(startUnix) && startUnix > 0 && startUnix < nowSec;
  const endUnix = zonedUnix(form.end, form.zone);
  const endPassed = Number.isFinite(endUnix) && endUnix > 0 && endUnix <= nowSec;

  // set synchronously on the first press, per wallet: a double press in the same tick never sends a second create,
  // and another wallet connected meanwhile is not held up by this one's
  const inFlight = useRef(new Set<string>());
  const create = () => {
    const sender = address;
    if (!sender) return;
    const key = sender.toLowerCase();
    if (inFlight.current.has(key) || created || minePending || earlierPending || isSendBusy(sender)) return;
    inFlight.current.add(key);
    setError(null);
    setCreates((c) => ({ ...c, [key]: {} }));
    // the zone is not on chain: kept in this browser, so the organiser pages can show the event's own times
    eventZone.saveCreate(DEFAULT_CHAIN_ID, sender, form.zone);
    // the wallet connected when this create settles: only the sender is told, or taken to the event
    const senderConnected = () => {
      const live = getAccount(wagmiConfig).address;
      return !!live && isAddressEqual(live, sender);
    };
    const drop = () =>
      setCreates((c) => {
        const next = { ...c };
        delete next[key];
        return next;
      });
    const onMined = (receipt: TransactionReceipt) => {
      inFlight.current.delete(key);
      // the lists of this wallet's events (home and Manage your events) must show the new one
      void queryClient.invalidateQueries({ queryKey: ["organise", "mine"] });
      const [log] = parseEventLogs({ abi: presenceFactoryAbi, eventName: "EventCreated", logs: receipt.logs });
      const contract = log?.args.eventContract;
      if (contract) eventZone.settle(DEFAULT_CHAIN_ID, sender, contract);
      if (!senderConnected()) {
        setDrafts((d) => {
          const next = { ...d };
          delete next[key];
          return next;
        });
        // another wallet is connected: the record stays, so the sender is told once they come back
        drop();
        return;
      }
      // the event exists: its draft is never offered again, to this wallet or any other
      setDrafts((d) => {
        const next = { ...d };
        delete next[key];
        return next;
      });
      // locked from here: a second press would create a second event
      setCreates((c) => ({ ...c, [key]: { hash: receipt.transactionHash, created: true } }));
      if (factory) sentTxStore.forget(DEFAULT_CHAIN_ID, factory, sender, receipt.transactionHash);
      if (!contract)
        return setError({
          text: "The event was created, but its address could not be read. Open “Manage your events” (link below): it is listed there.",
          at: Date.now(),
        });
      router.push(paths.organiseEvent.getHref(contract));
    };
    const onFailed = (e: Error) => {
      inFlight.current.delete(key);
      drop();
      if (senderConnected()) setError({ text: e.message, at: Date.now() });
    };
    // each send keeps its own result: a second wallet's create does not drop this one's
    send
      .mutateAsync({
        expectedAccount: sender,
        prepare: async () => tx.create(PROTOCOL!.factory, build()),
        onSent: (hash) => setCreates((c) => (c[key] ? { ...c, [key]: { ...c[key], hash } } : c)),
      })
      .then(onMined, onFailed);
  };

  return (
    <div className="og-page" data-testid="create">
      <div className="og-create">
        <div className="og-create-main">
          <div className="flex flex-col gap-2">
            <h1 className="kb-h1">Create an event</h1>
            <p className="og-lede">
              Guests pay a refundable deposit to attend. After the event, you confirm who actually came, and the
              no-shows&apos; deposits are shared among the guests who did. A guest you leave off by mistake can
              challenge, and independent jurors on Kleros Court decide who is right.
            </p>
          </div>
          {/* connect, or switch a wallet that is on another network; nothing once it is ready */}
          {!restoring && (!address || chainId !== DEFAULT_CHAIN_ID) && (
            <div className="og-actions">
              <ConnectWallet text="Connect wallet" />
            </div>
          )}
          <GlassCard as="section" className="og-card">
            <div className="og-form" data-testid="create-form">
              <Field label="Event name" full hint="Shown to guests, and to Kleros jurors if there is a dispute.">
                <input
                  className="og-input"
                  value={form.name}
                  // a tab or another invisible character (pasted from a spreadsheet) becomes a space, as it is shown
                  onChange={(e) => {
                    const name = e.currentTarget.value.replace(CONTROL_CHARS, " ");
                    setForm((f) => ({ ...f, name }));
                  }}
                />
              </Field>
              <Field
                label="Luma event page"
                full
                hint="Required. Guests register there; Kickback only holds the deposits."
              >
                <input
                  className="og-input"
                  type="url"
                  value={form.url}
                  placeholder="https://luma.com/…"
                  onChange={set("url")}
                />
                {lumaNote && (
                  <span className="og-note" data-testid="luma-link-note">
                    {lumaNote} The link stored will be {normaliseLuma(typedUrl)}
                  </span>
                )}
              </Field>
              {filled && (
                <p className="og-note is-full -mt-2.5" role="status" data-testid="luma-fill">
                  {filled}
                </p>
              )}
              <Field label="Deposit in">
                <select className="og-input" value={form.asset} onChange={set("asset")}>
                  <option value="ETH">ETH</option>
                  <option value="token">A token (USDC, DAI…)</option>
                </select>
              </Field>
              <Field label={`Deposit${asset ? ` (${asset.symbol})` : ""}`}>
                <input className="og-input" inputMode="decimal" value={form.deposit} onChange={set("deposit")} />
                {depositShown && (
                  <span className="og-note" data-testid="deposit-shown">
                    {depositShown}
                  </span>
                )}
              </Field>
              {feeHint && <p className="og-note is-full -mt-2.5">{feeHint}</p>}
              {form.asset === "token" && (
                <Field
                  label="Token contract address"
                  full
                  hint={
                    token.data
                      ? token.data.symbol.trim().toUpperCase() === "ETH"
                        ? "This token calls itself ETH but is not ETH."
                        : `${token.data.symbol}, ${token.data.decimals} decimal places`
                      : token.isError
                        ? "Not a token on this network."
                        : tokenAddress && !isAddress(tokenAddress)
                          ? fullAddress
                            ? "This address has a typo in its capital letters."
                            : "Incomplete address: 0x followed by 40 characters."
                          : token.isFetching
                            ? "Loading the token…"
                            : "0x…"
                  }
                >
                  <input className="og-input is-mono" value={form.token} spellCheck={false} onChange={set("token")} />
                </Field>
              )}
              {form.asset === "token" && (
                <p className="og-note is-full -mt-2.5">
                  Tokens that keep a fee on each transfer, or that change balances on their own (rebasing), cannot take
                  deposits.
                </p>
              )}
              <Field
                label="Time zone of the event"
                full
                hint={`${zoneLabel(form.zone, zonedUnix(form.start, form.zone) || 0)}. Use the event's own time zone, as set on Luma. Your device is set to ${deviceZone.startsWith("Etc/") ? zoneLabel(deviceZone, Date.now() / 1000) : `${deviceZone.replace(/_/g, " ")} (${zoneLabel(deviceZone, Date.now() / 1000)})`}.`}
              >
                <select className="og-input" value={form.zone} onChange={setDate("zone")}>
                  {/* the zone list differs between the server and some browsers: the full list only once mounted */}
                  {(mounted ? zoneList(form.zone) : [form.zone]).map((z) => (
                    <option key={z} value={z}>
                      {z.replace(/_/g, " ")}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="Starts"
                hint={
                  startPassed
                    ? "This start time has already passed. Guests can still deposit until the event ends, but you will not be able to turn anyone away."
                    : shown(form.start)
                      ? `${shown(form.start)}, in the event's time zone (${zoneName}). The guest page shows each visitor this time in their own time zone.`
                      : `In the event's time zone (${zoneName})`
                }
              >
                <input className="og-input" type="datetime-local" value={form.start} onChange={setDate("start")} />
              </Field>
              <Field
                label="Ends"
                hint={
                  endPassed
                    ? "This end time has already passed. Choose a later end time."
                    : shown(form.end)
                      ? `${shown(form.end)}. Deposits stay open until then, for walk-ins.`
                      : "Deposits stay open until then, for walk-ins."
                }
              >
                <input className="og-input" type="datetime-local" value={form.end} onChange={setDate("end")} />
              </Field>
              <Field
                label="Days to confirm who came"
                hint={`${MIN_SETTLEMENT_WINDOW / 86_400} to ${MAX_SETTLEMENT_WINDOW / 86_400} days after the event ends. Once you confirm the list, guests left off have 1 day to challenge. Miss the deadline and every guest can withdraw their full deposit.`}
              >
                <input
                  className="og-input"
                  type="number"
                  min={MIN_SETTLEMENT_WINDOW / 86_400}
                  max={MAX_SETTLEMENT_WINDOW / 86_400}
                  step={1}
                  value={form.deadlineDays}
                  onChange={set("deadlineDays")}
                />
              </Field>
              <Field label="Capacity" hint="Leave empty for no limit.">
                <input
                  className="og-input"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  value={form.capacity}
                  onChange={set("capacity")}
                />
              </Field>
            </div>
          </GlassCard>
          <ErrorLine error={error} />
          {earlierPending && earlier && earlier.record.contractAccount && (
            <p className="og-note" data-testid="create-earlier" role="status">
              Your wallet is a Safe or smart account: the event you created is waiting in its queue. Approve or reject
              it there.{" "}
              <Button
                className="kb-link kb-tap"
                onPress={() => {
                  if (!factory || !address) return;
                  sentTxStore.forget(DEFAULT_CHAIN_ID, factory, address, earlier.record.hash);
                  void sent.refetch();
                }}
              >
                I rejected it in my wallet, create again
              </Button>
            </p>
          )}
          {earlierPending && earlier && !earlier.record.contractAccount && !earlierStale && (
            <p className="og-note" data-testid="create-earlier" role="status">
              An event you created from this wallet is still confirming (<TxLink tx={earlier.record.hash} />
              ). It will appear under{" "}
              <Link href={paths.organise.getHref()} className="kb-link">
                Manage your events
              </Link>
              .
            </p>
          )}
          {earlierPending && earlier && !earlier.record.contractAccount && earlierStale && (
            <p className="og-note" data-testid="create-earlier" role="status">
              An event you created from this wallet is still waiting to confirm (<TxLink tx={earlier.record.hash} />
              ). Speed it up or cancel it in your wallet. This page unlocks once it is confirmed or cancelled.
            </p>
          )}
          {minePending && (
            <p className="og-note" role="status" data-testid="create-pending">
              {mineSent ? (
                <>
                  Creating your event… Waiting for confirmation (<TxLink tx={mineSent} />
                  ). Keep this page open.
                </>
              ) : (
                "Confirm in your wallet."
              )}
            </p>
          )}
          {busyElsewhere && holder && (
            <p className="og-note" role="status" data-testid="elsewhere-pending">
              {holder.hash ? (
                <>
                  A transaction you sent from this wallet is still confirming (<TxLink tx={holder.hash} />
                  ). You can create the event once it is confirmed.
                </>
              ) : (
                "Your wallet has another request open. You can create the event once it is done."
              )}
            </p>
          )}
          {noticeContract && !created && !minePending && (
            <p className="og-success" data-testid="create-earlier" role="status">
              Your event was created.{" "}
              <Link href={paths.organiseEvent.getHref(noticeContract)} className="kb-link">
                Open the event
              </Link>
              .
            </p>
          )}
          {earlierFailed && (
            <p className="og-note" data-testid="create-earlier" role="status">
              Your earlier create did not go through, so you can create the event now.
            </p>
          )}
          {created && !error && (
            <p className="og-note" role="status">
              Your event is created. Opening it… If it does not open,{" "}
              <Link href={paths.organise.getHref()} className="kb-link">
                find it under Manage your events
              </Link>
              .
            </p>
          )}
          {/* the one step the organiser must come back for: said before they create, not discovered after */}
          <div className="og-duty" data-testid="create-duty">
            <p className="og-duty-title">Your job after the event: confirm who came</p>
            <p className="og-note">
              When the event ends, come back to Kickback and confirm who came, within{" "}
              {Number(form.deadlineDays) >= minDays && Number(form.deadlineDays) <= maxDays
                ? `${Number(form.deadlineDays)} ${Number(form.deadlineDays) === 1 ? "day" : "days"}`
                : "the days you chose"}
              . Nothing is paid out until you do, and if you miss the deadline every guest can take their full deposit
              back. Once the event is created, its page lets you add this to your calendar.
            </p>
          </div>
          <Primary
            gate={gate(created ? null : reason)}
            pending={minePending || created}
            busy={minePending || created}
            onPress={create}
          >
            {created ? "Opening your event…" : "Create the event"}
          </Primary>
          <p className="og-note">
            Runs on {DEFAULT_CHAIN.name}. Creating an event is free apart from the network fee: it takes one transaction
            from your wallet. The event&apos;s rules are fixed in the contract: nobody, including you, can change them
            or take the deposits. After the event, a guest you leave off the list can challenge. You can add them until
            the 1-day challenge window closes, or send the case to Kleros
            {fee === undefined ? "" : ` (currently ${formatEther(fee)} ETH)`} within 1 day of their challenge. If you do
            neither, they are added.
          </p>
        </div>
        <GuestPagePreview
          link={lumaLink}
          query={lumaQuery}
          name={form.name}
          when={
            shown(form.start) && shown(form.end) ? joinDateRange(shown(form.start), shown(form.end)) : shown(form.start)
          }
        />
      </div>
    </div>
  );
}

/**
 * Below the deposit card, guests see the event's Luma details when the Luma event is public: the same section,
 * drawn here as the organiser types.
 */
function GuestPagePreview({
  link,
  query,
  name,
  when,
}: {
  link: string | null;
  query: ReturnType<typeof useLumaDetails>;
  name: string;
  when: string;
}) {
  const luma = publicLuma(query.data);
  // one name in both places, as on the real guest page (the contract's name)
  const shownName = name.trim() || "Your event's name";
  const failed = !!link && query.isError && !query.isFetching;
  const status = !link
    ? "Paste the event's Luma link to see the details guests will see below the deposit card."
    : query.isPending || (query.isError && query.isFetching)
      ? "Reading the Luma page…"
      : query.isError
        ? "Luma did not answer, so the details cannot be shown right now. Guests still see the deposit card and a link to Luma."
        : !luma
          ? "This Luma event is private, so guests see only the deposit card and a link to Luma. Make it public on Luma to show its details here."
          : "Guests see these details from Luma below the deposit card.";
  return (
    <aside className="og-aside" aria-label="Guest page preview" data-testid="guest-preview">
      <h2 className="og-h2">Guest page preview</h2>
      <p className="og-note" data-testid="guest-preview-status" role="status">
        {status}
        {failed && (
          <>
            {" "}
            <Button className="kb-link kb-tap" onPress={() => void query.refetch()}>
              Try again
            </Button>
          </>
        )}
      </p>
      {link && (
        <div className="og-guest-preview">
          <div className="og-guest-head">
            <strong>{shownName}</strong>
            {when && <span>{when}</span>}
          </div>
          <EventDetailsView
            details={{
              title: luma ? shownName : null,
              name: null,
              when: luma ? when || null : null,
              where: null,
              venue: luma?.venue ?? null,
              hosts: luma?.hosts ?? [],
              moreHosts: luma?.moreHosts ?? 0,
              link,
            }}
            description={luma?.description ?? ""}
            coverUrl={luma?.cover ?? undefined}
            links={[]}
            preview={
              luma ? { title: luma.name ?? "", siteName: "Luma", image: luma.cover ? null : luma.social } : undefined
            }
          />
        </div>
      )}
    </aside>
  );
}
