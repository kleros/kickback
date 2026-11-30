"use client";

import { presenceEventAbi } from "@kickback/contracts";
import { cleanName, eventsOwnedBy } from "@kickback/core";
import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { useAccount, usePublicClient } from "wagmi";

import { DEFAULT_CHAIN_ID } from "@/config/chains";
import { FROM_BLOCK, PROTOCOL } from "@/config/protocol";

import { attentionOrder } from "../model/attentionOrder";

/**
 * The events the connected wallet organises now, with their names: the ones it created and the ones handed to it
 * (see eventsOwnedBy). An event it handed on is left out; a failed owner read keeps the row. The ones that need the
 * organiser come first (running or starting soonest, or holding deposits), then the rest newest first.
 */
export function useMyEvents() {
  const client = usePublicClient({ chainId: DEFAULT_CHAIN_ID });
  const { address } = useAccount();
  return useQuery({
    queryKey: ["organise", "mine", DEFAULT_CHAIN_ID, address?.toLowerCase()],
    enabled: !!client && !!address && PROTOCOL !== null,
    queryFn: async () => {
      const contracts = await eventsOwnedBy(client!, PROTOCOL!.factory, address!, FROM_BLOCK);
      const read = <T>(
        contract: Address,
        functionName: "eventName" | "eventStart" | "eventEnd" | "phase" | "stakerCount",
      ) =>
        client!
          .readContract({ address: contract, abi: presenceEventAbi, functionName })
          .then((v) => v as T)
          .catch(() => null);
      const num = (v: bigint | number | null) => (v === null ? null : Number(v));
      // the chain's clock, so a local chain moved forward orders the events as the pages see them
      const [block, rows] = await Promise.all([
        client!.getBlock().catch(() => null),
        Promise.all(
          contracts.map(async (contract) => {
            const [name, eventStart, eventEnd, phase, stakerCount] = await Promise.all([
              read<string>(contract, "eventName"),
              read<bigint>(contract, "eventStart"),
              read<bigint>(contract, "eventEnd"),
              read<number>(contract, "phase"),
              read<bigint>(contract, "stakerCount"),
            ]);
            return {
              contract,
              // shown in the list: invisible and direction-changing characters removed ("" falls back to the address)
              name: name === null ? null : cleanName(name),
              eventStart: num(eventStart),
              eventEnd: num(eventEnd),
              phase: num(phase),
              stakerCount: num(stakerCount),
            };
          }),
        ),
      ]);
      const now = block ? Number(block.timestamp) : Math.floor(Date.now() / 1000);
      return attentionOrder(rows, now);
    },
  });
}
