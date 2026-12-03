import {
  encodeAbiParameters,
  parseAbi,
  parseEventLogs,
  toEventSelector,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { describe, expect, it, vi } from "vitest";

import {
  checkSentTx,
  classifySentTx,
  createSentTxStore,
  DROPPED_AFTER_MS,
  reconcileSentTx,
  safeExecutionOf,
  sentTxKey,
  type SentTx,
} from "../sentTx";

const ALICE: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const BOB: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const EVENT: Address = "0xd5c6A73c05FA431c748781DaBAA99Fe2590d677D";
const OTHER_EVENT: Address = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const HASH: Hash = `0x${"ab".repeat(32)}`;
const NEWER: Hash = `0x${"cd".repeat(32)}`;
const NOW = 10_000_000;

const record = (overrides: Partial<SentTx> = {}): SentTx => ({
  hash: HASH,
  account: ALICE,
  contract: EVENT,
  chainId: 1,
  at: NOW,
  txNonce: 0,
  ...overrides,
});

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

const notFound = (name: string) => Object.assign(new Error(name), { name });

/** A chain that knows only what it is told. */
function chain({
  receipt = null,
  receiptAfterNonce = receipt,
  nonce = 0,
  known = false,
}: {
  receipt?: { status: "success" | "reverted" } | null;
  receiptAfterNonce?: { status: "success" | "reverted" } | null;
  nonce?: number;
  known?: boolean;
} = {}) {
  let receiptReads = 0;
  return {
    getTransactionReceipt: vi.fn(async () => {
      const answer = receiptReads++ === 0 ? receipt : receiptAfterNonce;
      if (!answer) throw notFound("TransactionReceiptNotFoundError");
      return answer;
    }),
    getTransactionCount: vi.fn(async () => nonce),
    getTransaction: vi.fn(async () => {
      if (!known) throw notFound("TransactionNotFoundError");
      return { nonce: 0 };
    }),
  };
}

type Client = Parameters<typeof checkSentTx>[0];
const asClient = (fake: ReturnType<typeof chain>) => fake as unknown as Client;

describe("classifySentTx", () => {
  const reads = { receipt: null, nonceNow: null, txKnown: null };

  it("a receipt settles it either way", () => {
    expect(classifySentTx(record(), { ...reads, receipt: { status: "success" } }, NOW)).toBe("mined");
    expect(classifySentTx(record(), { ...reads, receipt: { status: "reverted" } }, NOW)).toBe("failed");
  });

  it("its nonce used by another transaction while it is unknown: replaced (sped up or cancelled)", () => {
    expect(classifySentTx(record(), { ...reads, nonceNow: 1, txKnown: false }, NOW)).toBe("replaced");
  });

  it("its nonce used but the network still knows it: pending", () => {
    expect(classifySentTx(record(), { ...reads, nonceNow: 1, txKnown: true }, NOW)).toBe("pending");
  });

  it("unknown 30 minutes on: dropped", () => {
    expect(DROPPED_AFTER_MS).toBe(30 * 60_000);
    const old = record({ at: NOW - DROPPED_AFTER_MS - 1 });
    expect(classifySentTx(old, { ...reads, nonceNow: 0, txKnown: false }, NOW)).toBe("dropped");
  });

  it("unknown exactly 30 minutes on: still pending", () => {
    const edge = record({ at: NOW - DROPPED_AFTER_MS });
    expect(classifySentTx(edge, { ...reads, nonceNow: 0, txKnown: false }, NOW)).toBe("pending");
  });

  it("a record stamped by a laptop clock far ahead of now ages by the gap, so it can still be dropped", () => {
    const skewed = record({ at: NOW + DROPPED_AFTER_MS + 1 });
    expect(classifySentTx(skewed, { ...reads, nonceNow: 0, txKnown: false }, NOW)).toBe("dropped");
    const slightly = record({ at: NOW + 1_000 });
    expect(classifySentTx(slightly, { ...reads, nonceNow: 0, txKnown: false }, NOW)).toBe("pending");
  });

  it("unknown a minute on: may still be on its way", () => {
    expect(classifySentTx(record({ at: NOW - 60_000 }), { ...reads, nonceNow: 0, txKnown: false }, NOW)).toBe(
      "pending",
    );
  });

  it("a record without a nonce can only be dropped by age", () => {
    const old = record({ txNonce: null, at: NOW - DROPPED_AFTER_MS - 1 });
    expect(classifySentTx(old, { ...reads, txKnown: false }, NOW)).toBe("dropped");
    expect(classifySentTx(record({ txNonce: null }), { ...reads, txKnown: false }, NOW)).toBe("pending");
    expect(classifySentTx(record({ txNonce: null }), { ...reads, nonceNow: 9, txKnown: false }, NOW)).toBe("pending");
  });
});

describe("checkSentTx against the network", () => {
  it("failed on-chain", async () => {
    await expect(checkSentTx(asClient(chain({ receipt: { status: "reverted" } })), record(), NOW)).resolves.toBe(
      "failed",
    );
  });

  it("cancelled in the wallet (a later transaction used its nonce)", async () => {
    await expect(checkSentTx(asClient(chain({ nonce: 1 })), record(), NOW)).resolves.toBe("replaced");
  });

  it("mined between the first receipt read and the nonce read: mined, not replaced", async () => {
    const fake = chain({ receipt: null, receiptAfterNonce: { status: "success" }, nonce: 1 });
    await expect(checkSentTx(asClient(fake), record(), NOW)).resolves.toBe("mined");
  });

  it("the network never saw it, 31 minutes on", async () => {
    const old = record({ at: NOW - 31 * 60_000 });
    await expect(checkSentTx(asClient(chain()), old, NOW)).resolves.toBe("dropped");
  });

  it("exactly 30 minutes on, nonce unused: pending, without asking for the transaction", async () => {
    const fake = chain();
    await expect(checkSentTx(asClient(fake), record({ at: NOW - DROPPED_AFTER_MS }), NOW)).resolves.toBe("pending");
    expect(fake.getTransaction).not.toHaveBeenCalled();
  });

  it("reads the account's mined nonce, not its pending one", async () => {
    const fake = chain();
    await checkSentTx(asClient(fake), record({ at: NOW - 60_000 }), NOW);
    expect(fake.getTransactionCount).toHaveBeenCalledWith({ address: ALICE, blockTag: "latest" });
  });

  it("a minute on, nothing yet: pending, without asking for the transaction", async () => {
    const fake = chain();
    await expect(checkSentTx(asClient(fake), record({ at: NOW - 60_000 }), NOW)).resolves.toBe("pending");
    expect(fake.getTransaction).not.toHaveBeenCalled();
  });

  it("a read that fails cannot tell: pending", async () => {
    const fake = chain();
    fake.getTransactionReceipt.mockRejectedValueOnce(new Error("429 Too Many Requests"));
    await expect(checkSentTx(asClient(fake), record({ at: 0 }), NOW)).resolves.toBe("pending");
  });
});

describe("the store", () => {
  it("one record per chain, contract and account, read back only for the account that sent it", () => {
    const storage = memoryStorage();
    const store = createSentTxStore(storage);
    store.save(record());
    expect(store.read(1, EVENT, ALICE)).toEqual(record());
    expect(store.read(1, EVENT, BOB)).toBeNull();
    expect(store.read(1, OTHER_EVENT, ALICE)).toBeNull();
    expect(store.read(31337, EVENT, ALICE)).toBeNull();
    expect([...storage.map.keys()]).toEqual([sentTxKey(1, EVENT, ALICE)]);
  });

  it("another account's send to the same event keeps this account's record", () => {
    const store = createSentTxStore(memoryStorage());
    store.save(record());
    store.save(record({ account: BOB, hash: NEWER }));
    expect(store.read(1, EVENT, ALICE)?.hash).toBe(HASH);
    expect(store.read(1, EVENT, BOB)?.hash).toBe(NEWER);
  });

  it("forgetting an older hash leaves a newer send's record alone", () => {
    const storage = memoryStorage();
    const store = createSentTxStore(storage);
    store.save(record({ hash: NEWER }));
    store.forget(1, EVENT, ALICE, HASH);
    expect(store.read(1, EVENT, ALICE)?.hash).toBe(NEWER);
    expect(createSentTxStore(storage).read(1, EVENT, ALICE)?.hash).toBe(NEWER);
    store.forget(1, EVENT, ALICE, NEWER);
    expect(store.read(1, EVENT, ALICE)).toBeNull();
    expect(createSentTxStore(storage).read(1, EVENT, ALICE)).toBeNull();
  });

  it("a record survives a reload: a fresh store reads what an earlier page saved", () => {
    const storage = memoryStorage();
    createSentTxStore(storage).save(record({ txNonce: 4 }));
    expect(createSentTxStore(storage).read(1, EVENT, ALICE)).toEqual(record({ txNonce: 4 }));
  });

  it.each([
    ["an account that is no address", { account: "x" }],
    ["a contract that is no address", { contract: "garbage" }],
    ["a hash that is not 32 bytes", { hash: "0xabc" }],
    ["a chain id that is no integer", { chainId: "1" }],
    ["a time that is no number", { at: "yesterday" }],
  ])("a stored record with %s is no record", async (_, broken) => {
    const storage = memoryStorage();
    storage.map.set(sentTxKey(1, EVENT, ALICE), JSON.stringify({ ...record(), ...broken }));
    const store = createSentTxStore(storage);
    expect(store.read(1, EVENT, ALICE)).toBeNull();
    await expect(
      reconcileSentTx(asClient(chain()), store, { chainId: 1, contract: EVENT, account: ALICE }, NOW),
    ).resolves.toBeNull();
  });

  it.each([["3"], [3.5], [-1]])("a stored nonce of %j reads back as unknown", (txNonce) => {
    const storage = memoryStorage();
    storage.map.set(sentTxKey(1, EVENT, ALICE), JSON.stringify({ ...record(), txNonce }));
    expect(createSentTxStore(storage).read(1, EVENT, ALICE)).toEqual(record({ txNonce: null }));
  });

  it("a stored record with only a guessed `nonce` reads back with its nonce unknown, so it is never replaced", async () => {
    const storage = memoryStorage();
    const { txNonce: _, ...rest } = record({ at: NOW - 60_000 });
    storage.map.set(sentTxKey(1, EVENT, ALICE), JSON.stringify({ ...rest, nonce: 0 }));
    const store = createSentTxStore(storage);
    expect(store.read(1, EVENT, ALICE)?.txNonce).toBeNull();
    await expect(
      reconcileSentTx(asClient(chain({ nonce: 1 })), store, { chainId: 1, contract: EVENT, account: ALICE }, NOW),
    ).resolves.toMatchObject({ outcome: "pending" });
    expect(store.read(1, EVENT, ALICE)).not.toBeNull();
  });

  it("a browser that refuses to store still remembers what this tab sent", () => {
    const store = createSentTxStore({
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    });
    store.save(record());
    expect(store.read(1, EVENT, ALICE)).toEqual(record());
  });

  it("an unreadable stored value is no record", () => {
    const storage = memoryStorage();
    storage.map.set(sentTxKey(1, EVENT, ALICE), "{not json");
    expect(createSentTxStore(storage).read(1, EVENT, ALICE)).toBeNull();
  });
});

describe("reconcileSentTx", () => {
  it.each([
    ["failed", chain({ receipt: { status: "reverted" } }), record()],
    ["replaced", chain({ nonce: 1 }), record()],
    ["dropped", chain(), record({ at: NOW - 31 * 60_000 })],
  ] as const)("forgets a record that %s", async (outcome, fake, saved) => {
    const store = createSentTxStore(memoryStorage());
    store.save(saved);
    await expect(
      reconcileSentTx(asClient(fake), store, { chainId: 1, contract: EVENT, account: ALICE }, NOW),
    ).resolves.toEqual({ record: saved, outcome });
    expect(store.read(1, EVENT, ALICE)).toBeNull();
  });

  it.each([
    ["pending", chain()],
    ["mined", chain({ receipt: { status: "success" } })],
  ] as const)("keeps a record that is %s", async (outcome, fake) => {
    const store = createSentTxStore(memoryStorage());
    store.save(record());
    await expect(
      reconcileSentTx(asClient(fake), store, { chainId: 1, contract: EVENT, account: ALICE }, NOW),
    ).resolves.toMatchObject({ outcome });
    expect(store.read(1, EVENT, ALICE)).not.toBeNull();
  });

  it("a pending record learns its transaction's nonce once the network knows it", async () => {
    const store = createSentTxStore(memoryStorage());
    store.save(record({ txNonce: null }));
    const fake = chain({ known: true });
    fake.getTransaction.mockResolvedValue({ nonce: 7 });
    await expect(
      reconcileSentTx(asClient(fake), store, { chainId: 1, contract: EVENT, account: ALICE }, NOW),
    ).resolves.toMatchObject({ outcome: "pending" });
    expect(store.read(1, EVENT, ALICE)?.txNonce).toBe(7);
  });

  it("a pending record the network does not know yet keeps its nonce unknown", async () => {
    const store = createSentTxStore(memoryStorage());
    store.save(record({ txNonce: null }));
    await reconcileSentTx(asClient(chain()), store, { chainId: 1, contract: EVENT, account: ALICE }, NOW);
    expect(store.read(1, EVENT, ALICE)?.txNonce).toBeNull();
  });

  it("nothing saved: nothing to check", async () => {
    const store = createSentTxStore(memoryStorage());
    await expect(
      reconcileSentTx(asClient(chain()), store, { chainId: 1, contract: EVENT, account: ALICE }, NOW),
    ).resolves.toBeNull();
  });
});

describe("a Safe or smart account's send", () => {
  const safe = (overrides: Partial<SentTx> = {}) =>
    record({ txNonce: null, contractAccount: true, fromBlock: "5", at: NOW - 2 * 3_600_000, ...overrides });

  it("is never dropped for being unknown to the network: it waits in the account's queue", async () => {
    expect(classifySentTx(safe(), { receipt: null, nonceNow: null, txKnown: false }, NOW)).toBe("pending");
    const store = createSentTxStore(memoryStorage());
    store.save(safe());
    const fake = { ...chain(), getLogs: vi.fn(async () => []) };
    await expect(
      reconcileSentTx(fake as unknown as Client, store, { chainId: 1, contract: EVENT, account: ALICE }, NOW),
    ).resolves.toMatchObject({ outcome: "pending" });
    expect(store.read(1, EVENT, ALICE)).not.toBeNull();
  });

  it.each(["1.3.0", "1.4.1"] as const)(
    "is mined once a Safe %s executes it, as the transaction that carried it",
    async (version) => {
      const hash = (version === "1.3.0" ? `0x${"a1".repeat(32)}` : `0x${"a2".repeat(32)}`) as Hash;
      const store = createSentTxStore(memoryStorage());
      store.save(safe({ hash }));
      const fake = { ...chain(), ...safeChain([executionLog(version, "ExecutionSuccess", hash, 40n)], 60n) };
      const result = await reconcileSentTx(
        fake as unknown as Client,
        store,
        { chainId: 1, contract: EVENT, account: ALICE },
        NOW,
      );
      expect(result).toMatchObject({ outcome: "mined", record: { hash: NEWER } });
      expect(store.read(1, EVENT, ALICE)?.hash).toBe(NEWER);
    },
  );

  it.each(["1.3.0", "1.4.1"] as const)("fails once a Safe %s's execution of it fails", async (version) => {
    const hash = (version === "1.3.0" ? `0x${"b1".repeat(32)}` : `0x${"b2".repeat(32)}`) as Hash;
    const store = createSentTxStore(memoryStorage());
    store.save(safe({ hash }));
    const fake = { ...chain(), ...safeChain([executionLog(version, "ExecutionFailure", hash, 40n)], 60n) };
    await expect(
      reconcileSentTx(fake as unknown as Client, store, { chainId: 1, contract: EVENT, account: ALICE }, NOW),
    ).resolves.toMatchObject({ outcome: "failed", record: { hash: NEWER } });
    expect(store.read(1, EVENT, ALICE)).toBeNull();
  });

  it("is still pending when the Safe executed another transaction", async () => {
    const hash = `0x${"c1".repeat(32)}` as Hash;
    const store = createSentTxStore(memoryStorage());
    store.save(safe({ hash }));
    const fake = { ...chain(), ...safeChain([executionLog("1.4.1", "ExecutionSuccess", HASH, 40n)], 60n) };
    await expect(
      reconcileSentTx(fake as unknown as Client, store, { chainId: 1, contract: EVENT, account: ALICE }, NOW),
    ).resolves.toMatchObject({ outcome: "pending" });
  });

  it("reads the Safe's history in chunks from the block it was sent at, then only the new blocks", async () => {
    const hash = `0x${"d1".repeat(32)}` as Hash;
    const store = createSentTxStore(memoryStorage());
    store.save(safe({ hash, fromBlock: "1000" }));
    const safeLogs = safeChain([], 12_000n);
    const fake = { ...chain(), getBlockNumber: safeLogs.getBlockNumber, getLogs: safeLogs.getLogs };
    const where = { chainId: 1, contract: EVENT, account: ALICE };
    await reconcileSentTx(fake as unknown as Client, store, where, NOW);
    const first = fake.getLogs.mock.calls.map(([p]) => [p.fromBlock, p.toBlock]);
    expect(first).toEqual([
      [1000n, 5999n],
      [6000n, 10_999n],
      [11_000n, 12_000n],
    ]);
    safeLogs.latest = 12_010n;
    await reconcileSentTx(fake as unknown as Client, store, where, NOW);
    // the last 64 blocks are read again, as a reorg may still change them
    expect(fake.getLogs.mock.calls.slice(3).map(([p]) => [p.fromBlock, p.toBlock])).toEqual([[11_937n, 12_010n]]);
  });
});

describe("safeExecutionOf", () => {
  it.each(["1.3.0", "1.4.1"] as const)("reads a Safe %s log", (version) => {
    expect(safeExecutionOf(executionLog(version, "ExecutionSuccess", HASH, 1n))).toEqual({
      txHash: HASH,
      success: true,
    });
    expect(safeExecutionOf(executionLog(version, "ExecutionFailure", HASH, 1n))).toEqual({
      txHash: HASH,
      success: false,
    });
  });

  it("ignores another event", () => {
    expect(safeExecutionOf({ topics: [`0x${"00".repeat(32)}`, HASH], data: "0x" })).toBeNull();
  });
});

const SAFE_ABI = parseAbi([
  "event ExecutionSuccess(bytes32 txHash, uint256 payment)",
  "event ExecutionFailure(bytes32 txHash, uint256 payment)",
]);

/** A log as the Safe emits it: v1.3.0 puts txHash in the data, v1.4.1 indexes it (`bytes32 indexed txHash`). */
function executionLog(
  version: "1.3.0" | "1.4.1",
  name: "ExecutionSuccess" | "ExecutionFailure",
  txHash: Hash,
  blockNumber: bigint,
) {
  const topic = toEventSelector(`${name}(bytes32,uint256)`);
  const payment = encodeAbiParameters([{ type: "uint256" }], [0n]);
  return {
    address: ALICE,
    blockHash: NEWER,
    blockNumber,
    logIndex: 0,
    transactionHash: NEWER,
    transactionIndex: 0,
    removed: false,
    ...(version === "1.4.1"
      ? { topics: [topic, txHash] as [Hex, ...Hex[]], data: payment }
      : {
          topics: [topic] as [Hex, ...Hex[]],
          data: encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [txHash, 0n]),
        }),
  };
}

/** A Safe's logs, decoded the way viem's getLogs does (not strict: a log in the other layout is kept, undecoded). */
function safeChain(logs: ReturnType<typeof executionLog>[], latest: bigint) {
  const fake = {
    latest,
    getBlockNumber: vi.fn(async () => fake.latest),
    getLogs: vi.fn(async (p: { fromBlock: bigint; toBlock: bigint }) =>
      parseEventLogs({
        abi: SAFE_ABI,
        strict: false,
        logs: logs.filter((l) => l.blockNumber >= p.fromBlock && l.blockNumber <= p.toBlock),
      }),
    ),
  };
  return fake;
}
