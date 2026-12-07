import type { Hex } from "viem";

import { DEFAULT_LOG_CHUNK } from "./constants";
import { shortMessage } from "./kickbackError";

/** Code of a contract, not of a plain wallet (an EIP-7702 delegated wallet is still a plain wallet). */
export const isContractCode = (code: Hex | undefined | null): boolean =>
  !!code && code !== "0x" && !/^0xef0100[0-9a-f]{40}$/i.test(code);

export interface BlockRange {
  fromBlock: bigint;
  toBlock: bigint;
}
export interface LogsReader<L> {
  getLogs: (range: BlockRange) => Promise<readonly L[]>;
  getBlockNumber?: () => Promise<bigint>;
}
export interface ChunkOptions<L = unknown> {
  retries?: number;
  delayMs?: number;
  minStep?: number;
  /** Stop after the chunk where this first returns true (for example once a one-off log is found). */
  stopWhen?: (found: readonly L[]) => boolean;
}

/**
 * eth_getLogs over a block range in chunks of `step` blocks, so public RPCs that cap the range still
 * answer. A failing chunk is retried `retries` times with growing pauses, then split in halves down to
 * `minStep` blocks; only then does the scan stop, with a message saying what to change.
 */
export async function getLogsChunked<L>(
  reader: LogsReader<L>,
  fromBlock: number | bigint,
  toBlock: number | bigint | "latest" = "latest",
  step: number = DEFAULT_LOG_CHUNK,
  { retries = 3, delayMs = 1000, minStep = 100, stopWhen }: ChunkOptions<L> = {},
): Promise<L[]> {
  if (!Number.isInteger(step) || step < 1)
    throw new Error(`getLogsChunked: the chunk size must be a whole number of blocks, 1 or more (got ${step})`);
  if (toBlock === "latest" && !reader.getBlockNumber)
    throw new Error('getLogsChunked: toBlock "latest" needs getBlockNumber');
  const latest = toBlock === "latest" ? Number(await reader.getBlockNumber!()) : Number(toBlock);
  const out: L[] = [];
  const range = async (from: number, to: number): Promise<void> => {
    let err: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, delayMs * 2 ** (attempt - 1)));
      try {
        out.push(...(await reader.getLogs({ fromBlock: BigInt(from), toBlock: BigInt(to) })));
        return;
      } catch (e) {
        err = e;
      }
    }
    if (to - from + 1 > minStep) {
      const mid = from + Math.floor((to - from + 1) / 2);
      await range(from, mid - 1);
      return range(mid, to);
    }
    throw new Error(
      `Could not read the contract's history for blocks ${from}–${to} from the RPC after ${retries + 1} tries ` +
        `(${shortMessage(err)}). Try again in a few minutes, or use another RPC.`,
    );
  };
  for (let start = Number(fromBlock); start <= latest; start += step) {
    await range(start, Math.min(start + step - 1, latest));
    if (stopWhen?.(out)) break;
  }
  return out;
}

/** Blocks a reorg may still change: about two epochs on Ethereum, after which a block is final. */
export const REORG_MARGIN = 64n;

/** What a repeated scan has read: its logs up to `through`, a block no reorg will change any more. */
export interface LogScan<L> {
  logs: L[];
  through: bigint;
}

/**
 * The logs from `start` to `latest`, reading only the blocks a scan under `key` has not read before. Logs more than
 * `margin` blocks deep are kept in `cache`; newer ones are read again next time, as a reorg may still change them.
 * A failed read leaves the cache as it was.
 */
export async function readLogsSince<L extends { blockNumber: bigint | null }>(
  cache: Map<string, LogScan<L>>,
  key: string,
  start: bigint,
  latest: bigint,
  read: (fromBlock: bigint, toBlock: bigint) => Promise<readonly L[]>,
  margin: bigint = REORG_MARGIN,
): Promise<L[]> {
  const kept = cache.get(key)?.logs ?? [];
  const from = cache.has(key) ? cache.get(key)!.through + 1n : start;
  const fresh = from <= latest ? await read(from, latest) : [];
  const through = latest - margin;
  if (through >= from) {
    const settled = fresh.filter((l) => l.blockNumber !== null && l.blockNumber <= through);
    cache.set(key, { logs: [...kept, ...settled], through });
  }
  return [...kept, ...fresh];
}
