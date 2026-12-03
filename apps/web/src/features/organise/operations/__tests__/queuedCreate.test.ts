import type { Address } from "viem";
import { describe, expect, it, vi } from "vitest";

import { findQueuedCreate } from "../queuedCreate";

const FACTORY: Address = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const SAFE: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const EVENT: Address = "0xd5c6A73c05FA431c748781DaBAA99Fe2590d677D";

function chain(created: bigint | null, latest: bigint) {
  const fake = {
    latest,
    getBlockNumber: vi.fn(async () => fake.latest),
    getLogs: vi.fn(async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) =>
      created !== null && created >= fromBlock && created <= toBlock
        ? [{ blockNumber: created, args: { eventContract: EVENT } }]
        : [],
    ),
  };
  return fake;
}

type Client = Parameters<typeof findQueuedCreate>[0];
const ranges = (fake: ReturnType<typeof chain>) =>
  fake.getLogs.mock.calls.map(([r]) => [Number(r.fromBlock), Number(r.toBlock)]);

describe("findQueuedCreate", () => {
  it("reads the factory's logs in chunks from the block the create was sent at, then only new blocks", async () => {
    const fake = chain(null, 11_000n);
    await expect(findQueuedCreate(fake as unknown as Client, 1, FACTORY, SAFE, 1_000n)).resolves.toBeNull();
    expect(ranges(fake)).toEqual([
      [1_000, 5_999],
      [6_000, 10_999],
      [11_000, 11_000],
    ]);
    fake.getLogs.mockClear();
    fake.latest = 11_020n;
    await findQueuedCreate(fake as unknown as Client, 1, FACTORY, SAFE, 1_000n);
    expect(ranges(fake)).toEqual([[10_937, 11_020]]);
  });

  it("finds the event once the Safe executed the create, and stops reading there", async () => {
    const fake = chain(3_000n, 20_000n);
    await expect(findQueuedCreate(fake as unknown as Client, 1, FACTORY, EVENT, 1_000n)).resolves.toBe(EVENT);
    expect(ranges(fake)).toEqual([[1_000, 5_999]]);
  });
});
