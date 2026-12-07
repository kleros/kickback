"use client";

import { presenceEventAbi } from "@kickback/contracts";
import { useQuery } from "@tanstack/react-query";
import { parseAbiItem, toFunctionSelector, type AbiEvent, type AbiFunction, type Address, type Hash } from "viem";
import { usePublicClient } from "wagmi";

import { STALE_TIME } from "@/lib/query";

import { DEFAULT_CHAIN_ID } from "@/config/chains";
import { FROM_BLOCK } from "@/config/protocol";

import { organiserKey } from "./useOrganiserEvent";
import { foldRecord, type RecordLog, type RulingLog, type TxInfo } from "../model/record";
import { readLogsFrom, readRecordLogs } from "../operations/recordLogs";

const NAMES = [
  "EventCreated",
  "Deposited",
  "Rejected",
  "Paid",
  "PaymentFailed",
  "ListClosed",
  "AttendeeAdded",
  "Challenged",
  "ChallengeMatched",
  "ChallengeResolved",
  "HeldShareSplit",
  "PayoutsReleased",
  "Cancelled",
  // handovers to another organiser (and the first organiser, in the creation transaction)
  "OwnershipTransferred",
  // a handover offered by the organiser (transferOwnership), before the new wallet accepts it
  "OwnershipTransferStarted",
];
/** The function each selector calls, to tell a claim (withdraw) from a send (distribute), and an answer's kind. */
const FUNCTIONS = new Map(
  (presenceEventAbi as readonly { type: string; name?: string }[])
    .filter((item) => item.type === "function")
    .map((item) => [toFunctionSelector(item as AbiFunction), item.name!] as const),
);
/** The logs whose transaction is read: who sent it, and what it called. */
const READ_TX = new Set(["Paid", "PaymentFailed", "ChallengeResolved", "PayoutsReleased"]);
/** A mined transaction never changes: each is read once per page. */
const TX_CACHE = new Map<string, TxInfo>();
const EVENTS = (presenceEventAbi as readonly { type: string; name?: string }[]).filter(
  (item) => item.type === "event" && NAMES.includes(item.name ?? ""),
) as unknown as AbiEvent[];
type Log = { eventName?: string; blockNumber: bigint | null };
/** The Dispute Resolver's own log when a case's ruling is recorded on it (executeRuling): ERC-792's Ruling. */
const RULING = parseAbiItem("event Ruling(address indexed _arbitrator, uint256 indexed _disputeID, uint256 _ruling)");

/** Every money transaction of the event, from its own logs: the organiser's record. */
export function useEventRecord(contract: Address) {
  const client = usePublicClient({ chainId: DEFAULT_CHAIN_ID });
  return useQuery({
    queryKey: [...organiserKey(contract), "record"],
    enabled: client !== undefined,
    staleTime: STALE_TIME.live,
    refetchInterval: 30_000,
    queryFn: async () => {
      const key = `${DEFAULT_CHAIN_ID}:${contract.toLowerCase()}`;
      const getBlockNumber = () => client!.getBlockNumber({ cacheTime: 0 });
      // the creation block is found once; each refresh then reads only the new blocks
      const logs = await readRecordLogs(
        {
          getLogs: async ({ fromBlock, toBlock }) =>
            (await client!.getLogs({ address: contract, events: EVENTS, fromBlock, toBlock })) as unknown as Log[],
          getBlockNumber,
        },
        key,
        FROM_BLOCK,
      );
      const all = logs as unknown as RecordLog[];
      // the transaction that recorded each case's ruling, on the Dispute Resolver (shared with other apps): only this
      // event's arbitrator and its own case numbers
      const matched = all.filter((l) => l.eventName === "ChallengeMatched" && l.args.arbitratorDisputeID !== undefined);
      let rulings: RulingLog[] = [];
      if (matched.length > 0) {
        const [resolver, arbitrator] = await Promise.all([
          client!.readContract({ address: contract, abi: presenceEventAbi, functionName: "disputeResolver" }),
          client!.readContract({ address: contract, abi: presenceEventAbi, functionName: "arbitrator" }),
        ]);
        const ids = matched.map((l) => l.args.arbitratorDisputeID!);
        const from = matched.reduce(
          (m, l) => (l.blockNumber !== null && l.blockNumber < m ? l.blockNumber : m),
          matched[0]!.blockNumber ?? 0n,
        );
        // a new case reads its rulings from the first case's block again: the key names the cases
        const found = await readLogsFrom(
          {
            getLogs: ({ fromBlock, toBlock }) =>
              client!.getLogs({
                address: resolver,
                event: RULING,
                args: { _arbitrator: arbitrator, _disputeID: ids },
                fromBlock,
                toBlock,
              }),
            getBlockNumber,
          },
          `${key}:rulings:${resolver.toLowerCase()}:${arbitrator.toLowerCase()}:${ids.join(",")}`,
          from,
        );
        rulings = found
          .filter((l) => l.transactionHash && l.blockNumber !== null && l.args._disputeID !== undefined)
          .map((l) => ({
            tx: l.transactionHash!,
            block: l.blockNumber!,
            disputeID: l.args._disputeID!,
            ruling: Number(l.args._ruling ?? 0n),
          }));
      }
      const hashes = [
        ...new Set([
          ...all
            .filter((l) => READ_TX.has(l.eventName) && l.transactionHash)
            .map((l) => l.transactionHash!.toLowerCase()),
          ...rulings.map((r) => r.tx.toLowerCase()),
        ]),
      ];
      // a transaction that cannot be read keeps its payments, without "claimed" or "sent by" (read again on the next
      // refresh); it is counted, so the downloaded record is never saved with them missing
      const infos = await Promise.all(
        hashes.map(async (hash) => {
          const known = TX_CACHE.get(hash);
          if (known) return [hash, known] as const;
          try {
            const t = await client!.getTransaction({ hash: hash as Hash });
            const info: TxInfo = { from: t.from, fn: FUNCTIONS.get(t.input.slice(0, 10) as `0x${string}`) };
            TX_CACHE.set(hash, info);
            return [hash, info] as const;
          } catch {
            return undefined;
          }
        }),
      );
      const readTxs = infos.filter((i) => i !== undefined);
      return { ...foldRecord(all, new Map(readTxs), rulings), unreadTxs: hashes.length - readTxs.length };
    },
  });
}
