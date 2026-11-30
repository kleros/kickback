import { presenceEventAbi, presenceFactoryAbi } from "@kickback/contracts";
import {
  AbiDecodingDataSizeTooSmallError,
  AbiDecodingZeroDataError,
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  getAddress,
  isAddressEqual,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";

import { KickbackError, shortMessage } from "./kickbackError";
import { getLogsChunked, isContractCode } from "./logs";
import { isAddressStrict } from "./text";

/** The Proof of Presence contracts on one network. */
export interface Protocol {
  chainId: number;
  factory: Address;
  implementation?: Address;
  /** The factory's deploy block: events are never older. */
  fromBlock?: number;
  disputeResolver?: Address;
}

export type ReadClient = Pick<PublicClient, "getCode" | "readContract">;

/** Everything a page shows about an event, read on-chain in one round. */
export interface EventInfo {
  contract: Address;
  factory: Address;
  owner: Address;
  pendingOwner: Address;
  name: string;
  url: string;
  /** address(0) for ETH. */
  token: Address;
  symbol: string;
  decimals: number;
  depositAmount: bigint;
  /** Unix seconds. */
  eventStart: number;
  eventEnd: number;
  claimDeadline: number;
  /** 0 = no limit. */
  capacity: number;
  /** 0 Open, 1 Listed, 2 Finalized, 3 Cancelled. */
  phase: number;
  stakerCount: number;
  attendeeCount: number;
  /** Unix seconds; 0 until the list is closed. */
  challengeEndsAt: number;
  waitingChallenges: number;
  openCases: number;
  payoutShare: bigint;
  reservedPool: bigint;
  challengeEscrow: bigint;
  /** What the contract still owes wallets that refused a pushed payment (refunds and shares), in the event's asset. */
  owedTotal: bigint;
  /** ETH each side of a challenge pays: Kleros's fee for the case. */
  challengeDeposit: bigint;
  challengePeriod: number;
  matchPeriod: number;
  disputeResolver: Address;
  arbitrator: Address;
  policyURI: string;
}

export const isEth = (token: Address) => isAddressEqual(token, zeroAddress);

const FIELDS = [
  "factory",
  "owner",
  "pendingOwner",
  "eventName",
  "eventURL",
  "token",
  "tokenSymbol",
  "tokenDecimals",
  "depositAmount",
  "eventStart",
  "eventEnd",
  "claimDeadline",
  "capacity",
  "summary",
  "challengeDeposit",
  "challengePeriod",
  "matchPeriod",
  "disputeResolver",
  "arbitrator",
  "arbitrationSettings",
  "owedTotal",
] as const;

/**
 * The deposit asset's symbol as the pages show it. A token that calls itself "ETH" (or has no symbol) must never
 * read as real ETH, which challenge money is paid in on the same pages: it becomes "ETH-token" ("token").
 */
export function tokenSymbol(token: Address, symbol: string): string {
  if (isAddressEqual(token, zeroAddress)) return symbol;
  const s = symbol.trim();
  if (!s) return "token";
  return s.toUpperCase() === "ETH" ? `${s}-token` : symbol;
}

/**
 * The event at `address`, read on-chain and checked against `protocol`: the factory that made it
 * must be this app's and must list it (isEvent), so a look-alike contract is refused. Throws a
 * KickbackError: NOT_KICKBACK (not an address or not an event), NO_KICKBACK_CONTRACT (no code),
 * UNKNOWN_CODE (an event of another factory).
 */
export async function readEvent(
  client: ReadClient,
  address: string | undefined,
  protocol: Pick<Protocol, "factory"> | null,
): Promise<EventInfo> {
  if (!isAddressStrict(address))
    throw new KickbackError(
      `"${address ?? ""}" is not a contract address (0x… with 40 characters after it).`,
      "NOT_KICKBACK",
    );
  const contract = getAddress(String(address).toLowerCase());
  // one round: the code, the fields and the factory's listing are asked for together (viem batches them into one
  // request when the transport allows it), and judged below in order, so the first problem found is the one reported
  const [code, fields, listing] = await Promise.allSettled([
    client.getCode({ address: contract }),
    Promise.all(
      FIELDS.map((functionName) => client.readContract({ address: contract, abi: presenceEventAbi, functionName })),
    ),
    protocol
      ? client.readContract({
          address: protocol.factory,
          abi: presenceFactoryAbi,
          functionName: "isEvent",
          args: [contract],
        })
      : Promise.resolve(false),
  ]);
  // first the code: with none at the address the fields fail too (zero data), which is not a verdict on a contract
  if (code.status === "rejected") throw code.reason;
  if (!isContractCode(code.value))
    throw new KickbackError(`There is no contract at ${contract} on this network.`, "NO_KICKBACK_CONTRACT");
  if (fields.status === "rejected") {
    const e: unknown = fields.reason;
    // only an answer from the contract itself is a verdict on it; network trouble is passed on as it is
    const verdict =
      e instanceof BaseError &&
      !!e.walk(
        (x) =>
          x instanceof ContractFunctionZeroDataError ||
          x instanceof ContractFunctionRevertedError ||
          x instanceof AbiDecodingZeroDataError ||
          x instanceof AbiDecodingDataSizeTooSmallError,
      );
    if (!verdict) throw e;
    throw new KickbackError(
      `The contract at ${contract} is not a Proof of Presence event (${shortMessage(e)}).`,
      "NOT_KICKBACK",
      {
        cause: e,
      },
    );
  }
  const [
    factory,
    owner,
    pendingOwner,
    name,
    url,
    token,
    symbol,
    decimals,
    depositAmount,
    eventStart,
    eventEnd,
    claimDeadline,
    capacity,
    summary,
    challengeDeposit,
    challengePeriod,
    matchPeriod,
    disputeResolver,
    arbitrator,
    settings,
    owedTotal,
  ] = fields.value as unknown as [
    Address,
    Address,
    Address,
    string,
    string,
    Address,
    string,
    number,
    bigint,
    bigint,
    bigint,
    bigint,
    number,
    readonly [number, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint],
    bigint,
    bigint,
    bigint,
    Address,
    Address,
    readonly [string, string],
    bigint,
  ];
  if (protocol) {
    let listed = false;
    if (isAddressEqual(factory, protocol.factory)) {
      if (listing.status === "rejected") throw listing.reason;
      listed = listing.value;
    }
    if (!listed)
      throw new KickbackError(
        `The contract at ${contract} looks like an event, but it was not created by this site's factory (${protocol.factory}).`,
        "UNKNOWN_CODE",
      );
  }
  const [
    phase,
    stakerCount,
    attendeeCount,
    challengeEndsAt,
    waitingChallenges,
    openCases,
    payoutShare,
    reservedPool,
    challengeEscrow,
  ] = summary;
  return {
    contract,
    factory,
    owner,
    pendingOwner,
    name,
    url,
    token,
    symbol: tokenSymbol(token, symbol),
    decimals: Number(decimals),
    depositAmount,
    eventStart: Number(eventStart),
    eventEnd: Number(eventEnd),
    claimDeadline: Number(claimDeadline),
    capacity: Number(capacity),
    phase: Number(phase),
    stakerCount: Number(stakerCount),
    attendeeCount: Number(attendeeCount),
    challengeEndsAt: Number(challengeEndsAt),
    waitingChallenges: Number(waitingChallenges),
    openCases: Number(openCases),
    payoutShare,
    reservedPool,
    challengeEscrow,
    owedTotal,
    challengeDeposit,
    challengePeriod: Number(challengePeriod),
    matchPeriod: Number(matchPeriod),
    disputeResolver,
    arbitrator,
    policyURI: settings[1],
  };
}

/** One wallet's place in an event. */
export interface GuestInfo {
  /** 0 None, 1 Staker, 2 Rejected, 3 Refunded. */
  status: number;
  attended: boolean;
  /** The event's asset this wallet can withdraw now. */
  claimable: bigint;
  /** Challenge money (ETH) this wallet can withdraw now. */
  claimableEth: bigint;
  sharePaid: bigint;
  challenge: ChallengeInfo;
}

export interface ChallengeInfo {
  /** 0 None, 1 Waiting, 2 Disputed, 3 Resolved. */
  state: number;
  /** Unix seconds. */
  matchEndsAt: number;
  matcher: Address;
  organiser: Address;
  deposit: bigint;
  arbitratorDisputeID: bigint;
  localDisputeID: bigint;
  /** ETH spent on the Kleros fee. */
  arbitrationPaid: bigint;
}

export async function readGuest(
  client: Pick<PublicClient, "readContract">,
  contract: Address,
  wallet: Address,
): Promise<GuestInfo> {
  const c = { address: contract, abi: presenceEventAbi, args: [wallet] } as const;
  const [status, attended, claimable, sharePaid, challenge] = await Promise.all([
    client.readContract({ ...c, functionName: "status" }),
    client.readContract({ ...c, functionName: "attended" }),
    client.readContract({ ...c, functionName: "claimable" }),
    client.readContract({ ...c, functionName: "sharePaid" }),
    client.readContract({ ...c, functionName: "challenges" }),
  ]);
  return {
    status: Number(status),
    attended,
    claimable: claimable[0],
    claimableEth: claimable[1],
    sharePaid,
    challenge: challengeOf(challenge),
  };
}

type RawChallenge = readonly [number, bigint | number, Address, Address, bigint, bigint, bigint, bigint];
export function challengeOf(raw: RawChallenge): ChallengeInfo {
  const [state, matchEndsAt, matcher, organiser, deposit, arbitratorDisputeID, localDisputeID, arbitrationPaid] = raw;
  return {
    state: Number(state),
    matchEndsAt: Number(matchEndsAt),
    matcher,
    organiser,
    deposit,
    arbitratorDisputeID,
    localDisputeID,
    arbitrationPaid,
  };
}

/** The events an organiser created, newest first. */
export async function eventsOf(client: Pick<PublicClient, "readContract">, factory: Address, organiser: Address) {
  const list = await client.readContract({
    address: factory,
    abi: presenceFactoryAbi,
    functionName: "eventsOf",
    args: [organiser],
  });
  return [...list].reverse();
}

const OWNERSHIP_TRANSFERRED = {
  type: "event",
  name: "OwnershipTransferred",
  inputs: [
    { name: "previousOwner", type: "address", indexed: true },
    { name: "newOwner", type: "address", indexed: true },
  ],
} as const;

export type OwnedReadClient = Pick<PublicClient, "readContract" | "getLogs" | "getBlockNumber">;

/**
 * The events `wallet` organises now, newest first: the ones it created (factory.eventsOf) plus the ones
 * handed to it (OwnershipTransferred logs with it as the new owner, kept only when the emitter is one of
 * the factory's events, so an Ownable look-alike is ignored), each checked against its current owner().
 * A failed owner() read keeps the row.
 */
export async function eventsOwnedBy(
  client: OwnedReadClient,
  factory: Address,
  wallet: Address,
  fromBlock: number | bigint = 0,
  step?: number,
): Promise<Address[]> {
  const created = (await eventsOf(client, factory, wallet)) as Address[];
  const logs = await getLogsChunked(
    {
      getLogs: (range) => client.getLogs({ event: OWNERSHIP_TRANSFERRED, args: { newOwner: wallet }, ...range }),
      getBlockNumber: () => client.getBlockNumber(),
    },
    fromBlock,
    "latest",
    step,
  );
  // newest handover first
  const received = [...logs]
    .sort((a, b) => Number((b.blockNumber ?? 0n) - (a.blockNumber ?? 0n)) || (b.logIndex ?? 0) - (a.logIndex ?? 0))
    .map((l) => getAddress(l.address));
  // a creation also logs OwnershipTransferred(0, organiser), so both lists sort by their newest log;
  // a created event whose log is older than fromBlock keeps the factory's order, after the rest
  const mine = new Set(created.map((c) => c.toLowerCase()));
  const seen = new Set<string>();
  const candidates: { contract: Address; created: boolean }[] = [];
  for (const contract of [...received, ...created]) {
    const key = contract.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ contract, created: mine.has(key) });
  }
  const kept = await Promise.all(
    candidates.map(async ({ contract, created: isCreated }) => {
      if (!isCreated) {
        const isEvent = await client
          .readContract({ address: factory, abi: presenceFactoryAbi, functionName: "isEvent", args: [contract] })
          .catch(() => false);
        if (!isEvent) return null;
      }
      const owner = await client
        .readContract({ address: contract, abi: presenceEventAbi, functionName: "owner" })
        .catch(() => null);
      return !owner || isAddressEqual(owner, wallet) ? contract : null;
    }),
  );
  return kept.filter((c): c is Address => c !== null);
}

/** The `limit` newest events of the factory. */
export async function latestEvents(client: Pick<PublicClient, "readContract">, factory: Address, limit = 12) {
  const count = await client.readContract({ address: factory, abi: presenceFactoryAbi, functionName: "eventCount" });
  const n = BigInt(limit);
  const offset = count > n ? count - n : 0n;
  const list = await client.readContract({
    address: factory,
    abi: presenceFactoryAbi,
    functionName: "events",
    args: [offset, n],
  });
  return [...list].reverse();
}

/** "0.01 ETH", "25 USDC": the exact amount in the event's asset. */
export const amountText = (units: bigint, ev: Pick<EventInfo, "decimals" | "symbol">) =>
  `${trimUnits(units, ev.decimals)} ${ev.symbol}`;

function trimUnits(units: bigint, decimals: number) {
  const neg = units < 0n;
  const s = (neg ? -units : units).toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals) || "0";
  const frac = decimals ? s.slice(s.length - decimals).replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}
