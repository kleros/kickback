import { getLogsChunked, readLogsSince, type LogScan, type LogsReader } from "@kickback/core";

type Log = { eventName?: string; blockNumber: bigint | null };

/** Each event's creation block, found once per page. */
const CREATED = new Map<string, bigint>();
/** Each scan's logs so far: a refresh reads only the blocks since the last one. */
const SCANS = new Map<string, LogScan<Log>>();

/**
 * An event's logs from its creation to `latest`, for a record refreshed every few seconds: the creation block is
 * looked for once (from `firstBlock`, the factory's deploy), and each later refresh reads only the new blocks, in
 * chunks a public RPC answers. `key` names the chain, contract and filter.
 */
export async function readRecordLogs<L extends Log>(
  reader: LogsReader<L> & { getBlockNumber: () => Promise<bigint> },
  key: string,
  firstBlock: number,
): Promise<L[]> {
  let created = CREATED.get(key);
  if (created === undefined) {
    const isCreation = (l: L) => l.eventName === "EventCreated";
    const early = await getLogsChunked(reader, firstBlock, "latest", undefined, {
      stopWhen: (found) => found.some(isCreation),
    });
    const block = early.find(isCreation)?.blockNumber;
    if (block !== undefined && block !== null) CREATED.set(key, (created = block));
  }
  return readLogsFrom(reader, key, created ?? BigInt(firstBlock));
}

/** The logs from `fromBlock` to the latest block, reading only the blocks not read before under `key`. */
export async function readLogsFrom<L extends { blockNumber: bigint | null }>(
  reader: LogsReader<L> & { getBlockNumber: () => Promise<bigint> },
  key: string,
  fromBlock: bigint,
): Promise<L[]> {
  return readLogsSince(
    SCANS as unknown as Map<string, LogScan<L>>,
    key,
    fromBlock,
    await reader.getBlockNumber(),
    (from, to) => getLogsChunked(reader, from, to),
  );
}
