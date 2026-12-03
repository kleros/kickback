import type { ReactNode } from "react";

import { presenceEventAbi } from "@kickback/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { toFunctionSelector, type AbiFunction, type Address, type Hash } from "viem";
import { describe, expect, it, vi } from "vitest";

import { useEventRecord } from "../useEventRecord";

const client = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("wagmi", () => ({ usePublicClient: () => client.current }));
vi.mock("@/config/protocol", () => ({ FROM_BLOCK: 0 }));
vi.mock("../useOrganiserEvent", () => ({ organiserKey: (a: string) => ["organise", a] }));

const A: Address = "0x00000000000000000000000000000000000000aA";
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hash;
const log = (eventName: string, n: number, args: Record<string, unknown> = {}) => ({
  eventName,
  args,
  transactionHash: tx(n),
  blockNumber: BigInt(n),
});
const withdraw = toFunctionSelector(
  presenceEventAbi.find((i) => i.type === "function" && i.name === "withdraw") as AbiFunction,
);

function read(getTransaction: (args: { hash: Hash }) => Promise<unknown>) {
  client.current = {
    getBlockNumber: async () => 10n,
    getLogs: async () => [
      log("EventCreated", 1),
      log("Deposited", 2, { staker: A, amount: 10n }),
      log("Paid", 3, { account: A, to: A, amount: 10n, eth: true }),
    ],
    getTransaction,
  };
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  );
  return renderHook(() => useEventRecord(`0x${"11".repeat(20)}`), { wrapper });
}

describe("useEventRecord", () => {
  it("counts a payment's transaction that could not be read, so the record is not saved without it", async () => {
    const { result } = read(async () => {
      throw new Error("HTTP request failed");
    });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data!.unreadTxs).toBe(1);
    expect(result.current.data!.wallets.get(A.toLowerCase())?.payments[0]?.via).toBeUndefined();
  });

  it("reads who sent each payment, with nothing left unread", async () => {
    const { result } = read(async ({ hash }) => ({ from: A, input: `${withdraw}`, hash }));
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data!.unreadTxs).toBe(0);
    expect(result.current.data!.wallets.get(A.toLowerCase())?.payments[0]?.via).toBe("claimed");
  });
});
