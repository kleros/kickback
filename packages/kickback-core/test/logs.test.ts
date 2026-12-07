import { describe, expect, it } from "vitest";

import { getLogsChunked, readLogsSince } from "../src";

describe("getLogsChunked", () => {
  it("reads every chunk by default", async () => {
    const asked: bigint[] = [];
    const logs = await getLogsChunked(
      { getLogs: async ({ fromBlock }) => (asked.push(fromBlock), [fromBlock]) },
      0,
      29,
      10,
    );
    expect(logs).toEqual([0n, 10n, 20n]);
    expect(asked).toEqual([0n, 10n, 20n]);
  });

  it("stops after the chunk where stopWhen first holds", async () => {
    const asked: bigint[] = [];
    const logs = await getLogsChunked(
      {
        getLogs: async ({ fromBlock }) => {
          asked.push(fromBlock);
          return fromBlock === 10n ? ["created"] : [];
        },
      },
      0,
      49,
      10,
      { stopWhen: (found) => found.length > 0 },
    );
    expect(logs).toEqual(["created"]);
    expect(asked).toEqual([0n, 10n]);
  });
});

describe("readLogsSince", () => {
  type L = { blockNumber: bigint | null; id: string };
  const chain: L[] = [
    { blockNumber: 5n, id: "a" },
    { blockNumber: 150n, id: "b" },
    { blockNumber: 195n, id: "c" },
    { blockNumber: 260n, id: "d" },
  ];
  const reader =
    (asked: [bigint, bigint][], logs: L[] = chain) =>
    async (from: bigint, to: bigint) => {
      asked.push([from, to]);
      return logs.filter((l) => l.blockNumber! >= from && l.blockNumber! <= to);
    };

  it("reads only new blocks, and reads the last ones again in case of a reorg", async () => {
    const cache = new Map();
    const asked: [bigint, bigint][] = [];
    expect((await readLogsSince(cache, "k", 0n, 200n, reader(asked), 64n)).map((l) => l.id)).toEqual(["a", "b", "c"]);
    expect((await readLogsSince(cache, "k", 0n, 300n, reader(asked), 64n)).map((l) => l.id)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    // the first read keeps blocks 0–136; the second reads from 137
    expect(asked).toEqual([
      [0n, 200n],
      [137n, 300n],
    ]);
  });

  it("drops a log a reorg removed from the recent blocks", async () => {
    const cache = new Map();
    const asked: [bigint, bigint][] = [];
    await readLogsSince(cache, "k", 0n, 200n, reader(asked), 64n);
    const reorged = chain.filter((l) => l.id !== "c");
    const logs = await readLogsSince(cache, "k", 0n, 210n, reader(asked, reorged), 64n);
    expect(logs.map((l) => l.id)).toEqual(["a", "b"]);
  });

  it("keeps nothing while the chain is shorter than the margin, and nothing after a failed read", async () => {
    const cache = new Map();
    const asked: [bigint, bigint][] = [];
    await readLogsSince(cache, "k", 100n, 120n, reader(asked), 64n);
    expect(cache.size).toBe(0);
    await expect(readLogsSince(cache, "k", 0n, 200n, () => Promise.reject(new Error("rpc down")), 64n)).rejects.toThrow(
      "rpc down",
    );
    expect(cache.size).toBe(0);
    await readLogsSince(cache, "k", 0n, 200n, reader(asked), 64n);
    expect(asked.at(-1)).toEqual([0n, 200n]);
  });

  it("reads nothing when the node is behind the kept block", async () => {
    const cache = new Map();
    const asked: [bigint, bigint][] = [];
    await readLogsSince(cache, "k", 0n, 300n, reader(asked), 64n);
    const logs = await readLogsSince(cache, "k", 0n, 200n, reader(asked), 64n);
    expect(asked).toHaveLength(1);
    expect(logs.map((l) => l.id)).toEqual(["a", "b", "c"]);
  });
});
