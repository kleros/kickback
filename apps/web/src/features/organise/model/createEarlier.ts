import type { Hash } from "viem";

import type { SentTxOutcome } from "@/lib/web3/send";

/** How long a one-time notice about an earlier create (confirmed, or did not go through) is still worth showing. */
export const EARLIER_NOTICE_MS = 3_600_000;

/**
 * What the create page does with a create this wallet sent earlier (before a reload, or in another tab). A create
 * still pending always locks the button, however old it is: a second create would make a duplicate event once both
 * confirm. Only the one-time notices age out.
 */
export function earlierCreate(
  earlier: { record: { hash: Hash; at: number }; outcome: SentTxOutcome } | undefined,
  now: number,
) {
  if (!earlier) return { pending: false, stale: false, mined: undefined, failed: false };
  const recent = Math.abs(now - earlier.record.at) < EARLIER_NOTICE_MS;
  const pending = earlier.outcome === "pending";
  return {
    pending,
    /** Pending for over an hour: the wallet likely holds it (a low fee, a stuck nonce). */
    stale: pending && !recent,
    // a confirmed create is always read (and its record forgotten), so its "your event was created" link shows
    mined: earlier.outcome === "mined" ? earlier.record.hash : undefined,
    failed: recent && !pending && earlier.outcome !== "mined",
  };
}
