import type { KickbackEvent } from "@/lib/presence";

import { deadlineText } from "./when";

/** How far the start on chain may be from Luma's before guests are warned. */
export const START_SLACK_S = 5 * 60;

/**
 * A warning for guests while the organiser can still turn them away (until the start on chain): the start on chain
 * is more than a few minutes off Luma's, or it equals the end (the contract then allows turning guests away until
 * the very end). Null when there is nothing to warn about, or before the chain's time is known.
 */
export function timesWarning(
  event: Pick<KickbackEvent, "phase" | "eventStart" | "eventEnd" | "clock">,
  lumaStart: number | null | undefined,
  now: number | undefined,
): string[] | null {
  if (event.phase !== 0 || now === undefined || now >= event.eventStart) return null;
  const off = typeof lumaStart === "number" && Math.abs(lumaStart - event.eventStart) > START_SLACK_S;
  const same = event.eventEnd === event.eventStart;
  if (!off && !same) return null;
  return [
    off ? "The times on chain do not match Luma." : "On chain, the start and end are the same.",
    `The organiser can turn guests away until ${deadlineText(event.eventStart, event.clock)}.`,
  ];
}
