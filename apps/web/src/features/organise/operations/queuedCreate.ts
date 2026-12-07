import { presenceFactoryAbi } from "@kickback/contracts";
import { getLogsChunked, readLogsSince, type LogScan } from "@kickback/core";
import { getAbiItem, type Address, type PublicClient } from "viem";

type Created = { blockNumber: bigint | null; args: { eventContract?: Address } };

/** Each queued create's scan so far: a poll reads only the blocks since the last one. */
const SCANS = new Map<string, LogScan<Created>>();

/**
 * The event a Safe's or smart account's queued create made: the factory's EventCreated log for this organiser (an
 * indexed topic) since the block it was sent at, read in chunks a public RPC answers. Null while not created yet.
 */
export async function findQueuedCreate(
  client: Pick<PublicClient, "getLogs" | "getBlockNumber">,
  chainId: number,
  factory: Address,
  organiser: Address,
  fromBlock: bigint,
): Promise<Address | null> {
  const latest = await client.getBlockNumber({ cacheTime: 0 });
  const logs = await readLogsSince(
    SCANS,
    `${chainId}:${factory.toLowerCase()}:${organiser.toLowerCase()}:${fromBlock}`,
    fromBlock,
    latest,
    (from, to) =>
      getLogsChunked<Created>(
        {
          getLogs: ({ fromBlock: a, toBlock: b }) =>
            client.getLogs({
              address: factory,
              event: getAbiItem({ abi: presenceFactoryAbi, name: "EventCreated" }),
              args: { organiser },
              fromBlock: a,
              toBlock: b,
            }),
        },
        from,
        to,
        undefined,
        { retries: 0, stopWhen: (found) => found.length > 0 },
      ),
  );
  return logs[0]?.args.eventContract ?? null;
}
