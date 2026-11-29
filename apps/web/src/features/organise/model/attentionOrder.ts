/** What the organiser's event lists read of each event to put the ones that need her first. */
export interface AttentionFacts {
  /** 0 open, 1 list posted, 2 paid out, 3 cancelled; null when the read failed. */
  phase: number | null;
  eventStart: number | null;
  eventEnd: number | null;
  /** Deposits still held. */
  stakerCount: number | null;
}

/**
 * Whether an event still needs the organiser: still taking deposits, its list posted but not paid out yet, ended
 * with a list still to post, or holding deposits (a cancelled event whose guests have not all withdrawn).
 */
export const needsAttention = (e: AttentionFacts, now: number) =>
  (e.stakerCount ?? 0) > 0 || e.phase === 1 || (e.phase === 0 && e.eventEnd !== null && now < e.eventEnd);

/**
 * The organiser's events in the order she needs them: the ones that need her first, by start date (the one running
 * now or starting soonest leads), then the rest newest created first, as given. Rows whose reads failed go last.
 * `rows` come newest created first.
 */
export function attentionOrder<T extends AttentionFacts>(rows: readonly T[], now: number): T[] {
  const rank = (e: T) => (e.phase === null ? 2 : needsAttention(e, now) ? 0 : 1);
  return rows
    .map((row, i) => ({ row, i, rank: rank(row) }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.rank === 0) {
        const d = (a.row.eventStart ?? Infinity) - (b.row.eventStart ?? Infinity);
        if (d !== 0 && !Number.isNaN(d)) return d;
      }
      return a.i - b.i;
    })
    .map((x) => x.row);
}
