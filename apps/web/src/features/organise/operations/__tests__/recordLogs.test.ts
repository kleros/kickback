import { describe, expect, it, vi } from "vitest";

import { readRecordLogs } from "../recordLogs";

type L = { eventName?: string; blockNumber: bigint | null };

/** A chain whose logs are `logs`, and whose latest block is `latest`. */
function chain(logs: L[], latest: bigint) {
  const fake = {
    latest,
    getBlockNumber: vi.fn(async () => fake.latest),
    getLogs: vi.fn(async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) =>
      logs.filter((l) => l.blockNumber! >= fromBlock && l.blockNumber! <= toBlock),
    ),
  };
  return fake;
}

const ranges = (fake: ReturnType<typeof chain>) =>
  fake.getLogs.mock.calls.map(([r]) => [Number(r.fromBlock), Number(r.toBlock)]);

describe("readRecordLogs", () => {
  it("finds the creation once, then reads only the new blocks on each refresh", async () => {
    const logs: L[] = [
      { eventName: "EventCreated", blockNumber: 12_000n },
      { eventName: "Deposited", blockNumber: 14_000n },
    ];
    const fake = chain(logs, 20_000n);
    const first = await readRecordLogs(fake, "1:a", 0);
    expect(first.map((l) => l.eventName)).toEqual(["EventCreated", "Deposited"]);
    // the creation search stops at the chunk that holds it; the record reads from the creation block
    expect(ranges(fake)).toEqual([
      [0, 4999],
      [5000, 9999],
      [10_000, 14_999],
      [12_000, 16_999],
      [17_000, 20_000],
    ]);

    fake.getLogs.mockClear();
    logs.push({ eventName: "Deposited", blockNumber: 20_010n });
    fake.latest = 20_030n;
    const again = await readRecordLogs(fake, "1:a", 0);
    expect(again.map((l) => [l.eventName, l.blockNumber])).toEqual([
      ["EventCreated", 12_000n],
      ["Deposited", 14_000n],
      ["Deposited", 20_010n],
    ]);
    // only the blocks since the last refresh, and the last 64 again in case of a reorg
    expect(ranges(fake)).toEqual([[19_937, 20_030]]);
  });

  it("keeps a recent log out of the kept record until it is final", async () => {
    const logs: L[] = [
      { eventName: "EventCreated", blockNumber: 100n },
      { eventName: "Deposited", blockNumber: 190n },
    ];
    const fake = chain(logs, 200n);
    await readRecordLogs(fake, "1:b", 0);
    // a reorg drops the recent deposit
    logs.pop();
    fake.latest = 205n;
    expect((await readRecordLogs(fake, "1:b", 0)).map((l) => l.eventName)).toEqual(["EventCreated"]);
  });
});
