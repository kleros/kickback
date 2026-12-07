import type { EventInfo } from "@kickback/core";

type Info = Pick<EventInfo, "phase" | "depositAmount" | "stakerCount" | "attendeeCount" | "openCases" | "payoutShare">;
type Challenge = { wallet: string; state: number };

/**
 * The share each attendee gets, as the contract's release will work it out: all deposits split over the
 * attendees on the list, the guests ticked but not saved yet, one share for each open Kleros case and one for
 * each challenge still waiting (it ends as one more share: added, sent to Kleros with a share held, or accepted
 * at the release). After the release, the contract's own figure. A ticked challenger is counted once: adding
 * them resolves their challenge.
 */
export function projectedShare(info: Info, challenges: readonly Challenge[], ticked: readonly string[] = []) {
  const pool = info.depositAmount * BigInt(info.stakerCount);
  const tickedSet = new Set(ticked.map((w) => w.toLowerCase()));
  const waiting = challenges.filter((c) => c.state === 1 && !tickedSet.has(c.wallet.toLowerCase())).length;
  const attendees = info.attendeeCount + tickedSet.size;
  const shares = attendees + info.openCases + waiting;
  const share = info.phase === 2 ? info.payoutShare : shares ? pool / BigInt(shares) : null;
  return { pool, shares, attendees, waiting, share };
}

/**
 * Each attendee's share after the release once `lostRuled` ruled cases that went against the guest (or that Kleros
 * would not rule on) are settled, one at a time as the contract does: each settle takes the case out of
 * `openCases`, then splits its held share among the attendees and the cases still open.
 */
export function shareAfterSettling(share: bigint, attendeeCount: number, openCases: number, lostRuled: number) {
  let next = share;
  let open = openCases;
  for (let i = 0; i < lostRuled && open > 0; i++) {
    open -= 1;
    const ways = attendeeCount + open;
    if (ways <= 0) break;
    next += next / BigInt(ways);
  }
  return next;
}

/** Ruled cases whose settle splits their held share among the attendees: "did not come", or no ruling (0). */
export const lostRuledCount = (challenges: readonly { state: number; isRuled?: boolean; ruling?: number }[]) =>
  challenges.filter((c) => c.state === 2 && c.isRuled === true && (c.ruling === 0 || c.ruling === 2)).length;

/** Open cases with a final "came" ruling, not settled yet: their held share goes to that guest, never the attendees. */
export const cameRuledCount = (challenges: readonly { state: number; isRuled?: boolean; ruling?: number }[]) =>
  challenges.filter((c) => c.state === 2 && c.isRuled === true && c.ruling === 1).length;

/**
 * The open cases that can still raise every attendee's share: all but those Kleros finally ruled "came". A case not
 * ruled yet, ruled 0 or 2, or ruled but not recorded yet, still can.
 */
export const risingCases = (
  openCases: number,
  challenges: readonly { state: number; isRuled?: boolean; ruling?: number }[],
) => Math.max(0, openCases - Math.min(cameRuledCount(challenges), openCases));

/**
 * The record's note on a share still held after the release: for cases still being decided ("rises if that guest
 * loses"), for cases already ruled against their guest or left unruled ("rises once settled"), and for cases
 * Kleros ruled the guest came (that share goes to them). Each part starts with ". ", or is empty.
 */
export function heldShareNote(
  openCases: number,
  challenges: readonly { state: number; isRuled?: boolean; ruling?: number }[],
): string {
  const rising = risingCases(openCases, challenges);
  const came = openCases - rising;
  // ruled 0 or 2 and not settled yet: their share is split among the attendees once settled
  const settling = Math.min(lostRuledCount(challenges), rising);
  // still with the jurors (or ruled but not recorded yet)
  const deciding = rising - settling;
  return (
    (deciding > 0
      ? `. A share is still held for ${deciding === 1 ? "1 Kleros case still being decided, so this rises if that guest loses" : `${deciding} Kleros cases still being decided, so this rises for each guest who loses`}`
      : "") +
    (settling > 0
      ? `. A share is still held for ${settling === 1 ? "1 Kleros case already ruled, so this rises once that ruling is settled" : `${settling} Kleros cases already ruled, so this rises as each ruling is settled`}`
      : "") +
    (came > 0
      ? `. A share is still held for ${came === 1 ? "1 guest Kleros ruled came; it goes to them" : `${came} guests Kleros ruled came; each goes to that guest`} once settled`
      : "")
  );
}

const attendeesText = (n: number) => `${n} ${n === 1 ? "attendee" : "attendees"}`;
const isAre = (n: number) => (n === 1 ? "is" : "are");

/**
 * What is left to pay after the release, said for who is still unpaid: an attendee who claimed before a lost Kleros
 * case's held share was split is owed only the rest of their share. `refused` attendees' pushed payments were
 * refused by their wallet and wait for them on the guest page.
 */
export function unpaidLede(
  unpaid: readonly { owed: bigint; partlyPaid: boolean }[],
  total: number,
  share: bigint,
  fmt: (units: bigint) => string,
  refused = 0,
  /** Kleros cases still open: a lost case's held share is split among the attendees later. */
  openCases = 0,
  /** How many held shares have been split so far (undefined while the record is loading). */
  splits?: number,
  /** Of the open cases, those with a final "came" ruling: they can no longer raise the share. */
  cameRuled = 0,
  /** Of the open cases, those ruled against their guest, not settled yet: settling splits their held shares. */
  lostRuled = 0,
) {
  const n = unpaid.length;
  const came = Math.min(cameRuled, openCases);
  // the cases that can still raise the share: only these make it a share "so far"
  const rising = openCases - came;
  const soFar = rising > 0 ? " so far" : "";
  // of those, the ones already ruled other than "came" (only settling is left) and the ones still undecided
  const lost = Math.min(lostRuled, rising);
  const undecided = rising - lost;
  const after =
    splits === undefined || splits < 1
      ? "after a Kleros case's held share was split"
      : splits === 1
        ? "after the share held for a Kleros case was split"
        : `after the shares held for ${splits} Kleros cases were split`;
  const other = came > 0 || lost > 0 ? "other " : "";
  const heldParts = [
    lost === 1 &&
      "a share is held for the ruled Kleros case until someone settles it; then it is split among the attendees",
    lost > 1 &&
      `a share is held for each of the ${lost} ruled Kleros cases until someone settles them; then each is split among the attendees`,
    undecided === 1 &&
      `a share is held for the ${other}open Kleros case and is split among the attendees unless Kleros rules that guest came`,
    undecided > 1 &&
      `a share is held for each of the ${undecided} ${other}open Kleros cases, and each is split among the attendees unless Kleros rules that guest came`,
  ].filter((t): t is string => typeof t === "string");
  const held = heldParts.join(", and ");
  // a final "came" ruling not settled yet: its share is held for that guest, and changes nobody else's
  const cameText =
    came === 0
      ? ""
      : came === 1
        ? " A share is held for the guest Kleros ruled came until their case is settled; then it goes to them."
        : ` Shares are held for ${came} guests Kleros ruled came until their cases are settled; then each goes to that guest.`;
  if (n === 0)
    return refused > 0
      ? `Each attendee's share is ${fmt(share)}${soFar}. ${refused === 1 ? "All shares have been sent except one, whose wallet refuses the payment: it is kept for that guest, who can send it to another address on the guest page." : `All shares have been sent except ${refused}, whose wallets refuse the payment: they are kept for those guests, who can send them to another address on the guest page.`}${rising > 0 ? ` Also, ${held}.` : ""}${cameText}`
      : rising > 0
        ? `Each attendee's share is ${fmt(share)} so far. Every attendee has been paid so far; ${held}.${cameText}`
        : `Each attendee's share is ${fmt(share)}. Every attendee has been paid.${cameText}`;
  const partly = unpaid.filter((u) => u.partlyPaid);
  const send = `They can claim it on the guest page, or you can send what each is owed now (you pay the network fee). A wallet that refuses the payment keeps it on the guest page, where the guest can send it to another address. The Guests tab shows each payment.`;
  if (partly.length > 0) {
    const amounts = new Set(unpaid.map((u) => u.owed.toString()));
    const head = `${n} of ${attendeesText(total)} still ${n === 1 ? "has" : "have"} money to claim`;
    if (amounts.size === 1)
      return `${head}, ${after}. ${n === 1 ? "They are" : "Each is"} owed ${fmt(unpaid[0]!.owed)}. ${send}`;
    const k = partly.length;
    const full = n - k;
    const partOwed = new Set(partly.map((u) => u.owed.toString()));
    const partText =
      partOwed.size === 1
        ? `${k} ${isAre(k)} owed the rest of their share (${fmt(partly[0]!.owed)}${k === 1 ? "" : " each"}, ${after})`
        : `${k} ${isAre(k)} owed the rest of their share, ${after}`;
    return `${head}: ${partText}${full > 0 ? ` and ${full} ${isAre(full)} owed the full ${fmt(share)}` : ""}. ${send}`;
  }
  if (n < total)
    return `${n} of ${attendeesText(total)} ${n === 1 ? "has" : "have"} not been paid yet. ${n === 1 ? "They can claim" : "Each can claim"} ${fmt(share)}${soFar} on the guest page, or you can send ${n === 1 ? "it to them" : "them their shares"} now (you pay the network fee). The Guests tab shows each payment.`;
  return `Each attendee can claim ${fmt(share)}${soFar} on the guest page. You can also send every attendee their share now (you pay the network fee).`;
}
