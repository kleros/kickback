import type { Address, Hash } from "viem";

export interface WalletDeposits {
  /** The latest deposit's transaction and block. */
  txHash?: Hash;
  block?: bigint;
  /** The organiser turned the wallet away (Rejected): the deposit went back in full. */
  refundedBlock?: bigint;
  /** The latest payment out of the event to this wallet (Paid); `to` is where it went (another address for a claim
   * sent elsewhere, e.g. after the wallet refused ETH). */
  paid?: { amount: bigint; block: bigint; tx: Hash; eth: boolean; to?: Address };
  /** The wallet's challenge of the list (Challenged): the transaction that paid the Kleros fee. */
  challengeTx?: Hash;
  /** The latest payment to this wallet that it refused (PaymentFailed), until a later payment out to it (Paid). */
  refused?: { amount: bigint; block: bigint; tx: Hash; eth: boolean };
}

type GuestLog = {
  eventName: string;
  args: { staker?: Address; account?: Address; to?: Address; amount?: bigint; refunded?: bigint; eth?: boolean };
  transactionHash: Hash | null;
  blockNumber: bigint | null;
};

/**
 * Deposited, Rejected, Paid, PaymentFailed and Challenged logs, in chain order, folded per lower-case wallet. A
 * refused payment counts when it is in the event's asset (`token` set: eth false) or, in an ETH event, any refusal.
 */
export function foldGuestLogs(logs: readonly GuestLog[], token = false) {
  const byWallet = new Map<string, WalletDeposits>();
  for (const log of logs) {
    if (log.blockNumber === null || !log.transactionHash) continue;
    const wallet = (log.args.staker ?? log.args.account)?.toLowerCase();
    if (!wallet) continue;
    const seen = byWallet.get(wallet) ?? {};
    byWallet.set(wallet, seen);
    if (log.eventName === "Deposited") {
      seen.txHash = log.transactionHash;
      seen.block = log.blockNumber;
      seen.refundedBlock = undefined;
    } else if (log.eventName === "Rejected") seen.refundedBlock = log.blockNumber;
    else if (log.eventName === "Challenged") seen.challengeTx = log.transactionHash;
    else if (log.eventName === "PaymentFailed") {
      if (!token || !log.args.eth)
        seen.refused = {
          amount: log.args.amount ?? 0n,
          block: log.blockNumber,
          tx: log.transactionHash,
          eth: log.args.eth ?? false,
        };
    } else if (log.eventName === "Paid") {
      seen.paid = {
        amount: log.args.amount ?? 0n,
        block: log.blockNumber,
        tx: log.transactionHash,
        eth: log.args.eth ?? false,
        to: log.args.to,
      };
      // the refused money was taken since (a claim, possibly to another address, or a later send)
      if (!token || !log.args.eth) seen.refused = undefined;
    }
  }
  return byWallet;
}
