import type { QueryClient } from "@tanstack/react-query";
import type { PublicClient } from "viem";

import { STALE_TIME } from "@/lib/query";

/** How many blocks are read at once: a record of hundreds of deposits must not flood a public RPC. */
const PARALLEL = 5;

/**
 * The times (unix seconds) of `blocks`, each distinct block read once. Read through the query cache under the
 * same key as `useBlockTime`, so a time a page already read is reused (a mined block never changes). Rejects if
 * any read fails: the caller must not use a partial set.
 */
export async function readBlockTimes(
  queryClient: QueryClient,
  client: Pick<PublicClient, "getBlock">,
  chainId: number,
  blocks: readonly bigint[],
): Promise<Map<bigint, number>> {
  const distinct = [...new Set(blocks.map((b) => b.toString()))].map((b) => BigInt(b));
  const times = new Map<bigint, number>();
  for (let i = 0; i < distinct.length; i += PARALLEL) {
    const chunk = distinct.slice(i, i + PARALLEL);
    const read = await Promise.all(
      chunk.map((block) =>
        queryClient.fetchQuery({
          queryKey: ["block-time", chainId, block.toString()],
          staleTime: STALE_TIME.immutable,
          queryFn: async () => Number((await client.getBlock({ blockNumber: block })).timestamp),
        }),
      ),
    );
    chunk.forEach((block, j) => times.set(block, read[j]!));
  }
  return times;
}
