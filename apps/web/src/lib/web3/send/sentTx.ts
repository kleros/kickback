import { getLogsChunked, readLogsSince, type LogScan } from "@kickback/core";
import {
  isAddress,
  isAddressEqual,
  parseAbi,
  toEventSelector,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
} from "viem";

/**
 * The last transaction this browser sent to a contract, saved as soon as the wallet gave its hash, so a reload
 * while it waits for confirmation still knows about it. One record per chain and contract.
 */
export interface SentTx {
  hash: Hash;
  data?: string;
  value?: string;
  account: Address;
  contract: Address;
  chainId: number;
  /** Date.now() when the wallet returned the hash. */
  at: number;
  /**
   * The transaction's own nonce as the network reported it, null until then; never the account's pending
   * count, which an RPC other than the wallet's reads without the wallet's queued transactions.
   */
  txNonce: number | null;
  /**
   * The account is a contract (a Safe or another smart account): the wallet's hash may be its own queue's id, never
   * seen as a transaction on chain. Such a send is never called dropped or replaced for being unknown.
   */
  contractAccount?: boolean;
  /** A contract account's send: the block number (decimal text) when it was sent, where its execution is looked for. */
  fromBlock?: string;
}

/** Milliseconds between sending and `now`, either way round: `at` is the laptop clock, which can be set back. */
const ageOf = (record: SentTx, now: number) => Math.abs(now - record.at);

export type SentTxOutcome = "pending" | "mined" | "failed" | "replaced" | "dropped";

/** How long a transaction the network has never seen is still given to show up. */
export const DROPPED_AFTER_MS = 30 * 60_000;

/** Every sent-transaction record's storage key starts with this. */
export const SENT_TX_PREFIX = "kickback:sent-tx:";

/** One record per wallet: another account's send to the same event must not hide this one's pending deposit. */
export const sentTxKey = (chainId: number, contract: Address, account: Address) =>
  `${SENT_TX_PREFIX}${chainId}:${contract.toLowerCase()}:${account.toLowerCase()}`;

type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface SentTxStore {
  save(record: SentTx): void;
  /** Forgets the record only while it is still `hash`: a newer send keeps its own. */
  forget(chainId: number, contract: Address, account: Address, hash: Hash): void;
  read(chainId: number, contract: Address, account: Address): SentTx | null;
}

const isSentTx = (value: unknown): value is SentTx => {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<SentTx>;
  if (record.contractAccount !== undefined && typeof record.contractAccount !== "boolean") return false;
  if (record.fromBlock !== undefined && !/^\d+$/.test(String(record.fromBlock))) return false;
  return (
    typeof record.hash === "string" &&
    /^0x[0-9a-fA-F]{64}$/.test(record.hash) &&
    typeof record.account === "string" &&
    isAddress(record.account, { strict: false }) &&
    typeof record.contract === "string" &&
    isAddress(record.contract, { strict: false }) &&
    Number.isSafeInteger(record.chainId) &&
    Number.isFinite(record.at)
  );
};

const isNonce = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/**
 * `storage` is localStorage in the browser. What this tab sent is also held in memory, for a browser that
 * refuses to store it (private mode, storage full).
 */
export function createSentTxStore(storage: KeyValue | undefined): SentTxStore {
  const memory = new Map<string, SentTx>();

  const readStored = (key: string): SentTx | null => {
    try {
      const value: unknown = JSON.parse(storage?.getItem(key) ?? "null");
      return isSentTx(value) ? { ...value, txNonce: isNonce(value.txNonce) ? value.txNonce : null } : null;
    } catch {
      return null;
    }
  };

  return {
    save(record) {
      const key = sentTxKey(record.chainId, record.contract, record.account);
      memory.set(key, record);
      try {
        storage?.setItem(key, JSON.stringify(record));
      } catch {
        // memory still has it
      }
    },
    forget(chainId, contract, account, hash) {
      const key = sentTxKey(chainId, contract, account);
      if (memory.get(key)?.hash === hash) memory.delete(key);
      try {
        const stored = readStored(key);
        if (!stored || stored.hash === hash) storage?.removeItem(key);
      } catch {
        // nothing stored to forget
      }
    },
    read(chainId, contract, account) {
      const key = sentTxKey(chainId, contract, account);
      const mine = (record: SentTx | null | undefined): record is SentTx =>
        !!record &&
        record.chainId === chainId &&
        isAddressEqual(record.contract, contract) &&
        isAddressEqual(record.account, account);
      const stored = readStored(key);
      if (mine(stored)) return stored;
      const held = memory.get(key);
      return mine(held) ? held : null;
    },
  };
}

export interface SentTxReads {
  /** The receipt as last read, or null when the network has none. */
  receipt: { status: "success" | "reverted" } | null;
  /** The account's mined transaction count, or null when not read. */
  nonceNow: number | null;
  /** Whether the network knows the transaction (mined or in its pool), or null when not asked. */
  txKnown: boolean | null;
}

/**
 * What became of a saved transaction. A later transaction that used its nonce while it is unknown means the
 * wallet replaced it (sped up or cancelled); unknown and older than DROPPED_AFTER_MS means it was dropped.
 */
export function classifySentTx(record: SentTx, reads: SentTxReads, now: number): SentTxOutcome {
  if (reads.receipt) return reads.receipt.status === "success" ? "mined" : "failed";
  // a Safe's or smart account's send waits in its own queue (co-signers, a bundler): unknown is not dropped
  if (record.contractAccount) return "pending";
  if (record.txNonce !== null && reads.nonceNow !== null && reads.nonceNow > record.txNonce) {
    return reads.txKnown === false ? "replaced" : "pending";
  }
  if (ageOf(record, now) > DROPPED_AFTER_MS) return reads.txKnown === false ? "dropped" : "pending";
  return "pending";
}

type SentTxClient = Pick<PublicClient, "getTransactionReceipt" | "getTransactionCount" | "getTransaction"> &
  Partial<Pick<PublicClient, "getLogs" | "getBlockNumber">>;

/**
 * A Safe's execution of a queued transaction: `txHash` is the Safe transaction hash its wallet app returned. Only the
 * topic filter: Safe v1.3.0 puts `txHash` in the data, v1.4.1 indexes it, under the same topic.
 */
const SAFE_EXECUTION = parseAbi([
  "event ExecutionSuccess(bytes32 txHash, uint256 payment)",
  "event ExecutionFailure(bytes32 txHash, uint256 payment)",
]);
const EXECUTION_SUCCESS = toEventSelector("ExecutionSuccess(bytes32,uint256)");
const EXECUTION_FAILURE = toEventSelector("ExecutionFailure(bytes32,uint256)");

export interface RawLog {
  topics: readonly Hex[];
  data: Hex;
  blockNumber: bigint | null;
  transactionHash: Hash | null;
}

/** The Safe transaction hash and outcome of an ExecutionSuccess or ExecutionFailure log, from Safe v1.3.0 or v1.4.1. */
export function safeExecutionOf(log: Pick<RawLog, "topics" | "data">): { txHash: Hash; success: boolean } | null {
  const topic = log.topics[0]?.toLowerCase();
  if (topic !== EXECUTION_SUCCESS && topic !== EXECUTION_FAILURE) return null;
  // v1.4.1: ExecutionSuccess(bytes32 indexed txHash, uint256 payment); v1.3.0: both in the data
  const txHash = log.topics.length > 1 ? log.topics[1] : log.data.length >= 130 ? log.data.slice(0, 66) : undefined;
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return null;
  return { txHash: txHash as Hash, success: topic === EXECUTION_SUCCESS };
}

/** Each queued send's scan so far: a poll every few seconds reads only the blocks since the last one. */
const SAFE_SCANS = new Map<string, LogScan<RawLog>>();

/**
 * A contract account's queued send, found executed on chain: the Safe's ExecutionSuccess or ExecutionFailure log for
 * the hash the wallet returned, and the transaction that carried it. Null when not executed yet (or not a Safe).
 */
async function findSafeExecution(
  client: SentTxClient,
  record: SentTx,
): Promise<{ hash: Hash; success: boolean } | null> {
  if (!client.getLogs || !client.getBlockNumber || record.fromBlock === undefined) return null;
  const getLogs = client.getLogs;
  const mine = (log: RawLog) => safeExecutionOf(log)?.txHash.toLowerCase() === record.hash.toLowerCase();
  const latest = await client.getBlockNumber({ cacheTime: 0 });
  // the Safe's own executions only, in chunks a public RPC answers; only this send's log is kept
  const logs = await readLogsSince(
    SAFE_SCANS,
    `${record.chainId}:${record.account.toLowerCase()}:${record.hash.toLowerCase()}`,
    BigInt(record.fromBlock),
    latest,
    async (from, to) =>
      (
        await getLogsChunked<RawLog>(
          {
            getLogs: ({ fromBlock, toBlock }) =>
              getLogs({ address: record.account, events: SAFE_EXECUTION, fromBlock, toBlock }),
          },
          from,
          to,
          undefined,
          { retries: 0, stopWhen: (found) => found.some(mine) },
        )
      ).filter(mine),
  );
  const hit = logs[0];
  if (!hit?.transactionHash) return null;
  return { hash: hit.transactionHash, success: safeExecutionOf(hit)!.success };
}

const orNull = <T>(read: Promise<T>): Promise<T | null> =>
  read.catch((error: unknown) => {
    if (typeof error === "object" && error !== null && "name" in error && /NotFound/.test(String(error.name))) {
      return null;
    }
    throw error;
  });

/**
 * Reads the network about `record` in the order the outcome needs, then classifies it. A read that fails
 * leaves it pending: what cannot be told keeps blocking.
 */
export async function checkSentTx(client: SentTxClient, record: SentTx, now: number): Promise<SentTxOutcome> {
  try {
    const receipt = await orNull(client.getTransactionReceipt({ hash: record.hash }));
    if (receipt) return classifySentTx(record, { receipt, nonceNow: null, txKnown: null }, now);

    const nonceNow =
      record.txNonce === null
        ? null
        : await client.getTransactionCount({ address: record.account, blockTag: "latest" });
    const nonceUsed = record.txNonce !== null && nonceNow !== null && nonceNow > record.txNonce;
    if (!nonceUsed && ageOf(record, now) <= DROPPED_AFTER_MS) return "pending";

    // the nonce moved on: it may be this very transaction that just mined
    const again = nonceUsed ? await orNull(client.getTransactionReceipt({ hash: record.hash })) : null;
    const txKnown = again ? true : (await orNull(client.getTransaction({ hash: record.hash }))) !== null;
    return classifySentTx(record, { receipt: again, nonceNow, txKnown }, now);
  } catch {
    return "pending";
  }
}

/** Records the transaction's own nonce once the network knows it, unless a newer send replaced the record. */
export async function learnTxNonce(
  client: Pick<PublicClient, "getTransaction">,
  store: SentTxStore,
  record: SentTx,
): Promise<boolean> {
  const known = await client.getTransaction({ hash: record.hash }).catch(() => null);
  if (!known) return false;
  const current = store.read(record.chainId, record.contract, record.account);
  if (current?.hash === record.hash) store.save({ ...current, txNonce: known.nonce });
  return true;
}

/**
 * Checks the saved record and forgets it once it failed, was replaced or was dropped. A pending record whose
 * nonce is not known yet asks for it on every check.
 */
export async function reconcileSentTx(
  client: SentTxClient,
  store: SentTxStore,
  where: { chainId: number; contract: Address; account: Address },
  now: number,
): Promise<{ record: SentTx; outcome: SentTxOutcome } | null> {
  const record = store.read(where.chainId, where.contract, where.account);
  if (!record) return null;
  // a Safe executed the queued send: from here on the record is the transaction that carried it
  if (record.contractAccount) {
    const executed = await findSafeExecution(client, record).catch(() => null);
    if (executed) {
      const carried = { ...record, hash: executed.hash, contractAccount: false };
      if (executed.success) {
        store.save(carried);
        return { record: carried, outcome: "mined" };
      }
      store.forget(record.chainId, record.contract, record.account, record.hash);
      return { record: carried, outcome: "failed" };
    }
  }
  const outcome = await checkSentTx(client, record, now);
  if (outcome === "pending" && record.txNonce === null && !record.contractAccount)
    await learnTxNonce(client, store, record);
  if (outcome === "failed" || outcome === "replaced" || outcome === "dropped") {
    store.forget(record.chainId, record.contract, record.account, record.hash);
  }
  return { record, outcome };
}
