"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { presenceEventAbi } from "@kickback/contracts";
import { BATCH_SIZE, displayName } from "@kickback/core";
import { zeroAddress, type Address } from "viem";
import { usePublicClient } from "wagmi";

import { CopyButton } from "@/components/ui/CopyButton";
import { GlassCard } from "@/components/ui/GlassCard";
import { GradientButton } from "@/components/ui/GradientButton";
import { NumberPop } from "@/components/ui/NumberPop";

import { spanText, zonedDateText } from "@/utils/time";

import { downloadReminder, googleCalendarUrl, outlookCalendarUrl } from "@/lib/calendar";
import { useBlockTime } from "@/lib/web3/chain-time";

import { DEFAULT_CHAIN_ID } from "@/config/chains";
import { paths } from "@/config/paths";

import { Messages } from "./Messages";
import { Addr, ConfirmDialog, Figures, TxLink } from "./parts";
import { useEventRecord } from "../hooks/useEventRecord";
import { useOrganiserEvent } from "../hooks/useOrganiserEvent";
import { cameRuledCount, lostRuledCount, projectedShare, shareAfterSettling, unpaidLede } from "../model/payout";
import { casesLine, isFull, NEXT_STEP, payoutsReadyStep, type NextStep } from "../model/phase";
import { heldSplitCount } from "../model/record";
import { assetText, exactAssetText, listPostedMessage, TYPED_WORDS, when } from "../model/view";
import { browserZone, eventZone, zoneLabel } from "../model/zone";
import { tx } from "../operations/tx";

/** The lines for the Luma event's description: guests read them on Luma before they deposit. */
export const lumaDescription = (guestLink: string) =>
  `To register, send the refundable deposit here: ${guestLink}\n\nThen paste your deposit link into the registration question in Luma.`;

const LUMA_SETUP = [
  "On Luma, turn on “Require approval”, set “ETH Address” to Required, and add a required question: “Paste your Kickback deposit link”.",
  "Guests deposit, then paste their deposit link in their Luma registration.",
  "Approve each request that has a deposit; you can check them on the Guests tab.",
];

/** Said on a cancelled event's step: Luma is where guests registered, so they are told there. */
const LUMA_AFTER_CANCEL = " If you have not yet, cancel the event on Luma too, so registered guests are told.";

export function OverviewScreen({ court }: { court: string }) {
  const event = useOrganiserEvent();
  const { overview, phase, address } = event;
  const record = useEventRecord(address);
  // when payouts were released (or the event cancelled): the block's time, cached for good once read
  const releasedAt = useBlockTime(record.data?.released?.block).data;
  const cancelledAt = useBlockTime(record.data?.cancelled?.block).data;
  const [cancel, setCancel] = useState(false);
  const client = usePublicClient({ chainId: DEFAULT_CHAIN_ID });
  // the browser refused to copy the guest link: show all of it, to copy by hand
  const [linkCopyFailed, setLinkCopyFailed] = useState(false);
  // whether this browser already handed out this event's calendar reminders (a per-viewer convenience only)
  const reminderKey = `kb:reminder:${address.toLowerCase()}`;
  const [reminded, setReminded] = useState<string | null>(null);
  useEffect(() => {
    try {
      setReminded(window.localStorage.getItem(reminderKey));
    } catch {
      setReminded(null);
    }
  }, [reminderKey]);
  // the dialog belongs to the wallet that opened it: close it on Disconnect, an account or a network switch
  // the tell-guests message was copied: its box turns quiet (this page visit only)
  const [toldGuests, setToldGuests] = useState(false);
  const accountKey = event.account?.toLowerCase();
  useEffect(() => setCancel(false), [accountKey, event.onChain]);
  // the zone picked at create time, kept in this browser only (read after mount: the server has none)
  const [zones, setZones] = useState<{ event: string | null; device: string } | null>(null);
  useEffect(() => setZones({ event: eventZone.read(DEFAULT_CHAIN_ID, address), device: browserZone() }), [address]);
  const data = overview.data;
  if (!data || !phase) return <p className="og-note">Loading the event…</p>;
  const info = data.event;
  // a late challenge can still be inside its answer time after the window: releasePayouts waits for it
  const now = event.now ?? data.now;
  // after the end, cancelling on Luma does nothing: the guests are told there instead (as the cancel flow says)
  const lumaAfterCancel =
    now < info.eventEnd
      ? LUMA_AFTER_CANCEL
      : " If you have not yet, tell your guests on Luma that the event was cancelled.";
  // open: a challenge that can still be answered, or a case with Kleros (one whose answer time ran out is decided)
  const open = data.challenges.filter((c) => (c.state === 1 && now <= c.matchEndsAt) || c.state === 2).length;
  // not answered in time: added to the list when payouts are released (the Payout tab's own rule)
  const lapsed = info.phase === 1 ? data.challenges.filter((c) => c.state === 1 && now > c.matchEndsAt).length : 0;
  const waiting = data.challenges.filter((c) => c.state === 1 && now <= c.matchEndsAt);
  const lastAnswer = Math.max(0, ...waiting.map((c) => c.matchEndsAt));
  const full = isFull(info);
  // a cancelled event or a missed deadline: what guests have not taken back yet
  const refunding = phase === "Cancelled" || phase === "Past the deadline";
  const owed = data.booked.length;
  // refunds a wallet refused: still waiting for those guests on the guest page
  const refusedLeft = data.refundRefused.length;
  const refusedText =
    refusedLeft === 0
      ? ""
      : `${refusedLeft === 1 ? "1 guest's wallet refused its refund. They can still withdraw it" : `${refusedLeft} guests' wallets refused their refunds. They can still withdraw them`} on the guest page.`;
  const turnedAwayOwed = data.turnedAwayOwed.length;
  const heldNote = () => {
    const parts = [
      ...(turnedAwayOwed > 0
        ? [
            `${assetText(data.turnedAwayOwedTotal, info)} of ${turnedAwayOwed === 1 ? "a refund" : "refunds"} waiting to be withdrawn by ${turnedAwayOwed === 1 ? "a turned-away guest" : "turned-away guests"}`,
          ]
        : []),
      ...(info.phase === 2 && data.refused.length > 0
        ? [
            `${assetText(data.refusedTotal, info)} of ${data.refused.length === 1 ? "a share an attendee's wallet refused" : "shares attendees' wallets refused"} (kept for them on the guest page)`,
          ]
        : []),
    ];
    return parts.length ? `Includes ${parts.join(", and ")}.` : undefined;
  };
  const deposited = record.data
    ? [...record.data.wallets.values()].filter((w) => w.deposit).length
    : data.guests.length;
  const lead = phase === "Cancelled" ? "" : "The deadline to confirm who came has passed. ";
  const disputedCount = data.challenges.filter((c) => c.state === 2).length;
  // the Payout tab's own test for a ruling it can settle (a ruling above 2 reverts)
  const readyToSettle = data.challenges.filter(
    (c) => c.state === 2 && c.isRuled === true && (c.ruling ?? 99) <= 2,
  ).length;
  // final rulings Kleros has not recorded yet (the Payout tab offers "Record the ruling" for them)
  const toRecord = data.challenges.filter((c) => c.state === 2 && c.isRuled !== true && c.appeal?.final).length;
  const ready = Math.min(readyToSettle, disputedCount);
  // the ruled cases, said beside any challenge still waiting for an answer (settle first: the result counts)
  const rulingText = [
    ready === 1 && "1 Kleros ruling is ready to settle on the Payout tab: settle it so its result counts in the split.",
    ready > 1 &&
      `${ready} Kleros rulings are ready to settle on the Payout tab: settle them so their results count in the split.`,
    toRecord === 1 && "1 Kleros ruling is final but not yet recorded: record it on the Payout tab, then settle it.",
    toRecord > 1 &&
      `${toRecord} Kleros rulings are final but not yet recorded: record them on the Payout tab, then settle them.`,
  ]
    .filter(Boolean)
    .join(" ");
  const withRulings = rulingText ? ` ${rulingText}` : "";
  // the cases Kleros has not recorded a ruling for, by where they are: still with the jurors, ruled with the appeal
  // period open, or with the appeal time over and not final yet (the Payout tab's own states)
  const undecided = data.challenges.filter((c) => c.state === 2 && c.isRuled !== true);
  const withJurors = undecided.filter((c) => !c.appeal || (!c.appeal.final && !(c.appeal.end > 0))).length;
  const inAppealList = undecided.filter((c) => c.appeal && !c.appeal.final && c.appeal.end > 0 && now <= c.appeal.end);
  const inAppeal = inAppealList.length;
  const appealOver = undecided.filter(
    (c) => c.appeal && !c.appeal.final && c.appeal.end > 0 && now > c.appeal.end,
  ).length;
  const appealEnd = Math.max(0, ...inAppealList.map((c) => c.appeal!.end));
  const deciding = withJurors;
  // "the case" when it is the only one, else a count
  const nCases = (n: number, total: number) => (n === 1 ? (total === 1 ? "the case" : "1 case") : `${n} cases`);
  const appealText = [
    inAppeal > 0 &&
      `Kleros jurors have ruled on ${nCases(inAppeal, disputedCount)}; ${inAppeal === 1 ? "the ruling becomes" : "the rulings become"} final after ${when(appealEnd)} if no one appeals. Settle ${inAppeal === 1 ? "it" : "them"} on the Payout tab once ${inAppeal === 1 ? "it is" : "they are"} final.`,
    appealOver > 0 &&
      `The appeal time has ended for ${nCases(appealOver, disputedCount)}; settle ${appealOver === 1 ? "it" : "them"} once Kleros records the ${appealOver === 1 ? "ruling" : "rulings"}.`,
  ]
    .filter(Boolean)
    .join(" ");
  // Luma is the only place guests registered: a cancel is said there too (before the end, so they are told)
  const lumaCancel =
    now < info.eventEnd
      ? " Cancel the event on Luma too, so registered guests are told and approved registrations stop working."
      : " Tell your guests on Luma that the event was cancelled.";
  const cases = info.openCases;
  const casesText =
    readyToSettle === 0
      ? [
          `${cases === 1 ? "A share is held for the open Kleros case" : `A share is held for each of the ${cases} open Kleros cases`}.`,
          toRecord === 1 && "1 ruling is final but not yet recorded: record it on the Payout tab, then settle it.",
          toRecord > 1 &&
            `${toRecord} rulings are final but not yet recorded: record them on the Payout tab, then settle them.`,
          appealText,
          withJurors > 0 &&
            (withJurors === cases
              ? `Settle ${cases === 1 ? "it" : "each one"} on the Payout tab once the jurors rule.`
              : `${withJurors === 1 ? "1 case is" : `${withJurors} cases are`} still with the jurors: settle ${withJurors === 1 ? "it" : "each one"} on the Payout tab once the jurors rule.`),
        ]
          .filter(Boolean)
          .join(" ")
      : casesLine(cases, Math.min(readyToSettle, cases));
  // after the release, settling a lost ruled case first raises every share: one send then pays everyone what is
  // decided (in full once no other case is open; a case still open can still change the share)
  const lostRuled = info.phase === 2 ? lostRuledCount(data.challenges) : 0;
  const othersOpen = Math.max(0, info.openCases - lostRuled);
  const settleFirstText =
    lostRuled > 0 && data.unpaid.length > 0
      ? ` ${lostRuled === 1 ? "Settle the ruled case first" : `Settle the ${lostRuled} ruled cases first`}: each attendee's share then rises from ${assetText(info.payoutShare, info)} to ${assetText(shareAfterSettling(info.payoutShare, info.attendeeCount, info.openCases, lostRuled), info)}${
          othersOpen === 0
            ? ", so one send pays everyone in full. Sending now means a second payment for the difference later."
            : `, so one send then pays everyone what has been decided so far. Sending now means an extra payment for the difference later. ${othersOpen === 1 ? "The other open Kleros case still holds a share, so its ruling" : `${othersOpen} other open Kleros cases still hold a share each, so their rulings`} can still mean another payment.`
        }`
      : "";
  // open cases with a final "came" ruling never raise the share: the others still can
  const cameRuled = Math.min(cameRuledCount(data.challenges), info.openCases);
  const rising = info.openCases - cameRuled;
  const splits = heldSplitCount(record.data);
  const payText =
    data.unpaid.length > 0 || data.refused.length > 0
      ? " " +
        unpaidLede(
          data.unpaid,
          info.attendeeCount,
          info.payoutShare,
          (u) => assetText(u, info),
          data.refused.length,
          info.openCases,
          splits,
          cameRuled,
        )
      : "";
  // nothing to answer yet: say when to come back instead
  const step: NextStep = refunding
    ? owed > 0
      ? {
          title: NEXT_STEP[phase].title,
          detail: `${lead}${owed === 1 ? "1 guest has" : `${owed} guests have`} not withdrawn their deposit yet. They can withdraw it on the guest page, or you can send ${owed === 1 ? "the refund" : "the refunds"} on the Payout tab.${refusedText ? ` ${refusedText}` : ""}${phase === "Cancelled" ? lumaAfterCancel : ""}`,
          tab: "payout",
          action: "Open Payout",
        }
      : refusedLeft > 0
        ? {
            title: NEXT_STEP[phase].title,
            detail: `${lead}${refusedText} Every other guest's deposit has been returned.${phase === "Cancelled" ? lumaAfterCancel : ""}`,
            tab: null,
            action: null,
            done: true,
          }
        : {
            title: NEXT_STEP[phase].title,
            detail: `${lead}${deposited > 0 ? "Every guest's deposit has been returned." : "No guest had deposited, so there is nothing to return."}${phase === "Cancelled" ? lumaAfterCancel : ""}`,
            tab: null,
            action: null,
            done: true,
          }
    : phase === "Deposits open" && full
      ? {
          title: "The event is full",
          detail:
            "Every spot has a deposit, so no one else can deposit. To make room, turn a guest away on the Guests tab before the event starts: they get their deposit back in full and cannot deposit again.",
          tab: "guests",
          action: "Open Guests",
        }
      : phase === "Live now" && full
        ? {
            title: "The event is full",
            detail:
              "Every spot has a deposit and the event has started, so walk-ins cannot deposit and no one can be turned away. Check guests in on Luma as they arrive: only checked-in guests count as attendees.",
            tab: "guests",
            action: "Open Guests",
          }
        : phase === "Challenges pending" && waiting.length > 0
          ? {
              title: "Answer challenges",
              detail: `The challenge window is over, but ${waiting.length === 1 ? "1 challenge is" : `${waiting.length} challenges are`} ${event.isOwner ? "still waiting for your answer. If a guest did not come, send their case to Kleros. If they came, do nothing: they will be added when payouts are released." : "still waiting for the organiser's answer."} You can release payouts after ${when(lastAnswer)}.${withRulings}`,
              tab: "payout",
              action: "Open Payout",
            }
          : phase === "Challenge window" && open === 0
            ? {
                title: "Release payouts after the challenge window",
                detail: `${data.challenges.length ? "No open challenges." : "No challenges so far."}${
                  lapsed
                    ? ` ${lapsed === 1 ? "1 guest who challenged was" : `${lapsed} guests who challenged were`} not answered in time and will be added when payouts are released.`
                    : ""
                } After ${when(info.challengeEndsAt)}, release payouts on the Payout tab.`,
                tab: null,
                action: null,
              }
            : phase === "Challenge window" && waiting.length > 0
              ? {
                  title: "Answer challenges",
                  detail: `${waiting.length === 1 ? "1 challenge is" : `${waiting.length} challenges are`} ${event.isOwner ? "waiting for your answer" : "waiting for the organiser's answer"}. Add anyone who came. If a guest did not come, send their case to Kleros within 1 day of their challenge, or they will be added.${withRulings} Guests left off the list can still challenge until ${when(info.challengeEndsAt)}.`,
                  tab: "payout",
                  action: "Open Payout",
                }
              : phase === "Challenge window" && waiting.length === 0
                ? {
                    title:
                      readyToSettle > 0
                        ? readyToSettle === 1
                          ? "Settle the Kleros case"
                          : "Settle the Kleros cases"
                        : toRecord > 0
                          ? toRecord === 1
                            ? "Record the Kleros ruling"
                            : "Record the Kleros rulings"
                          : "Kleros is deciding",
                    detail: `${
                      readyToSettle === 0 && toRecord === 0
                        ? `${disputedCount === 1 ? "1 case is" : `${disputedCount} cases are`} with Kleros jurors. Send evidence (Luma check-in, photos) on each case page.`
                        : toRecord === 0
                          ? `${casesLine(disputedCount, ready)}${disputedCount > readyToSettle ? " Send evidence (Luma check-in, photos) on each case page that is still with the jurors." : ""}`
                          : `${rulingText}${appealText ? ` ${appealText}` : ""}${deciding > 0 ? ` ${deciding === 1 ? "1 case is" : `${deciding} cases are`} still with the jurors: send evidence (Luma check-in, photos) on each case page.` : ""}`
                    } Guests left off the list can still challenge until ${when(info.challengeEndsAt)}; if one does, answer it within 1 day. After that, release payouts on the Payout tab: a share is held for each case still with Kleros.`,
                    tab: "payout",
                    action: "Open Payout",
                  }
                : phase === "Payouts ready"
                  ? payoutsReadyStep({
                      openCases: info.openCases,
                      readyToSettle,
                      toRecord,
                      appealText,
                      withJurors,
                      // what the release gives each attendee: the Payout tab's own figure
                      share: projectedShare(info, data.challenges).share ?? 0n,
                      deposit: info.depositAmount,
                      fmt: (u) => assetText(u, info),
                    })
                  : phase === "Payouts released" && info.openCases > 0
                    ? {
                        title:
                          readyToSettle > 0
                            ? readyToSettle === 1
                              ? "Settle the Kleros case"
                              : "Settle the Kleros cases"
                            : toRecord > 0
                              ? toRecord === 1
                                ? "Record the Kleros ruling"
                                : "Record the Kleros rulings"
                              : withJurors === 0 && inAppeal + appealOver > 0
                                ? inAppeal + appealOver === 1
                                  ? "Wait for the final Kleros ruling"
                                  : "Wait for the final Kleros rulings"
                                : info.openCases === 1
                                  ? "Wait for the Kleros ruling"
                                  : "Wait for the Kleros rulings",
                        detail: casesText + (settleFirstText || payText),
                        tab: "payout",
                        action: "Open Payout",
                      }
                    : phase === "Payouts released" && data.unpaid.length === 0 && data.refused.length === 0
                      ? {
                          title: "All done",
                          detail:
                            rising > 0
                              ? "Every attendee has been paid their share so far."
                              : "Every attendee has been paid their share.",
                          tab: null,
                          action: null,
                          done: true,
                        }
                      : phase === "Payouts released" && data.unpaid.length === 0 && data.refused.length > 0
                        ? {
                            // every share was sent: only refused ones wait, for their guests to claim
                            title:
                              data.refused.length === 1
                                ? "Waiting for an attendee to claim"
                                : `Waiting for ${data.refused.length} attendees to claim`,
                            detail: unpaidLede(
                              data.unpaid,
                              info.attendeeCount,
                              info.payoutShare,
                              (u) => assetText(u, info),
                              data.refused.length,
                              info.openCases,
                              splits,
                              cameRuled,
                            ),
                            tab: null,
                            action: null,
                            done: true,
                          }
                        : phase === "Payouts released"
                          ? {
                              ...NEXT_STEP[phase],
                              detail: unpaidLede(
                                data.unpaid,
                                info.attendeeCount,
                                info.payoutShare,
                                (u) => assetText(u, info),
                                data.refused.length,
                                info.openCases,
                                splits,
                                cameRuled,
                              ),
                            }
                          : phase === "List not closed"
                            ? {
                                ...NEXT_STEP[phase],
                                detail: `${info.attendeeCount === 1 ? "1 guest is" : `${info.attendeeCount} guests are`} saved, but the list is not closed yet. Add anyone missing, then press “Confirm and close” on the Attendance tab by ${when(info.claimDeadline)}. Saving is not enough: if the list is not closed by then, every guest, including those you saved, can withdraw their full deposit, and no one gets a share. Closing starts the challenge window, which lasts ${spanText(info.challengePeriod)}.`,
                              }
                            : NEXT_STEP[phase];
  const booking = phase === "Deposits open" || phase === "Live now";
  // nothing tells the organiser when a step falls due except this page: a calendar entry does, made in this browser
  const organiserPage = `${typeof window === "undefined" ? "" : window.location.origin}${paths.organiseEvent.getHref(address)}`;
  const named = info.eventName || "your event";
  const reminder = !event.isOwner
    ? null
    : booking
      ? {
          kind: "confirm",
          title: "After the event: confirm who came",
          note: `Come back to this page after the event ends and confirm who came, by ${when(info.claimDeadline)}. Nothing is paid out until you do, and if you miss the deadline every guest can take their full deposit back. Put it in your calendar now, while you set up.`,
          file: "kickback-confirm-who-came.ics",
          entries: [
            {
              uid: `confirm-${address.toLowerCase()}@kickback`,
              label: "When the event ends",
              title: `Kickback: confirm who came at ${named}`,
              start: info.eventEnd,
              end: Math.min(info.claimDeadline, info.eventEnd + 3600),
              description: `Open the organiser page, load the Luma check-in export on the Attendance tab, then press “Confirm and close”. Deadline: ${when(info.claimDeadline)}. Payouts unlock ${spanText(info.challengePeriod)} after you close the list.`,
              url: organiserPage,
            },
            // a second nudge the day before the deadline, for a list that is still not closed
            ...(info.claimDeadline - 86_400 > info.eventEnd + 3600
              ? [
                  {
                    uid: `deadline-${address.toLowerCase()}@kickback`,
                    label: "The day before the deadline",
                    title: `Kickback: last day to confirm who came at ${named}`,
                    start: info.claimDeadline - 86_400,
                    end: info.claimDeadline - 86_400 + 1800,
                    description: `If you have not closed the attendance list yet, do it now: the deadline is ${when(info.claimDeadline)}. After it, every guest can take their full deposit back.`,
                    url: organiserPage,
                  },
                ]
              : []),
          ],
        }
      : phase === "Challenge window"
        ? {
            kind: "release",
            title: "Release payouts",
            note: `Payouts can be released from ${when(info.challengeEndsAt)}.`,
            file: "kickback-release-payouts.ics",
            entries: [
              {
                uid: `release-${address.toLowerCase()}@kickback`,
                label: "When payouts unlock",
                title: `Kickback: release payouts for ${named}`,
                start: info.challengeEndsAt,
                end: info.challengeEndsAt + 1800,
                description: "Open the organiser page and press “Release payouts” on the Payout tab.",
                url: organiserPage,
              },
            ],
          }
        : null;
  const markReminded = () => {
    if (!reminder) return;
    try {
      window.localStorage.setItem(reminderKey, reminder.kind);
    } catch {
      /* the button still works; it just shows again next time */
    }
    setReminded(reminder.kind);
  };
  const guestLink = `${typeof window === "undefined" ? "" : window.location.origin}${paths.event.getHref(address)}`;
  // the deadline guests read, on the event's own clock when this browser knows it, else in UTC (never the organiser's
  // device zone: a guest who reads only the day could miss the window)
  const challengeDeadline = zonedDateText(info.challengeEndsAt, zones?.event ?? "UTC");
  const guestMessage = listPostedMessage(displayName(info.name, "the event"), challengeDeadline, guestLink);
  const deadline =
    phase === "Deposits open"
      ? `Starts ${when(info.eventStart)} · deposits stay open until it ends`
      : phase === "Live now"
        ? full
          ? "The event is under way · it is full, so walk-ins cannot deposit"
          : `The event is under way · walk-ins can deposit until ${when(info.eventEnd)}`
        : phase === "Attendance due" || phase === "List not closed"
          ? `Confirm who came by ${when(info.claimDeadline)}`
          : phase === "Challenge window"
            ? `Challenges close ${when(info.challengeEndsAt)}`
            : phase === "Challenges pending" && waiting.length > 0
              ? `Answer by ${when(lastAnswer)}`
              : null;

  const cancelled = info.phase === 3;
  // the times in the right tense: an event cancelled before its start (or end) never started (or ended); while the
  // cancellation's time is still being read, a neutral "Planned" rather than a wrong tense
  const cancelTime = cancelled ? cancelledAt : undefined;
  const cancelUnknown = cancelled && cancelTime === undefined;
  const offBeforeStart = cancelled && cancelTime !== undefined && cancelTime < info.eventStart;
  const offBeforeEnd = cancelled && cancelTime !== undefined && cancelTime < info.eventEnd;
  const startLabel = offBeforeStart
    ? "Was to start"
    : cancelUnknown
      ? "Planned start"
      : now >= info.eventStart
        ? "Started"
        : "Starts";
  const endLabel = cancelled
    ? offBeforeEnd
      ? "Was to end"
      : cancelUnknown
        ? "Planned end"
        : "Ended"
    : now >= info.eventEnd
      ? "Ended · deposits closed"
      : "Ends · deposits close";
  const startVerb =
    offBeforeStart || (cancelled && now < info.eventStart)
      ? "was to start"
      : now >= info.eventStart
        ? "started"
        : "starts";
  // the handover offer still waiting, for its transaction
  const offer = record.data?.handoverOffers.find(
    (o) => o.outcome === "pending" && info.pendingOwner && o.to.toLowerCase() === info.pendingOwner.toLowerCase(),
  );
  // the pages show times in the device's zone: say so when the event was created for another one
  const zoneNote =
    zones?.event && zoneLabel(zones.event, info.eventStart) !== zoneLabel(zones.device, info.eventStart)
      ? `Times on these pages are in your device's time zone (${zones.device.replace(/_/g, " ")}, ${zoneLabel(zones.device, info.eventStart)}). You created this event in ${zones.event.replace(/_/g, " ")}, where it ${startVerb} ${zonedDateText(info.eventStart, zones.event)}.`
      : null;
  const hasDeposits = info.stakerCount > 0;
  const cancelNote = hasDeposits
    ? `Every guest gets their full deposit back, checked in or not: right after the cancel, your wallet asks you to confirm one more transaction that sends every deposit back.${lumaCancel} This cannot be undone.`
    : `No guest has a deposit, so nothing needs to be returned.${lumaCancel} This cannot be undone.`;
  const canCancel = event.isOwner && event.onChain && info.phase === 0 && now <= info.claimDeadline;
  // after a cancel: every guest who still has a deposit gets it sent back (up to BATCH_SIZE at once; the Payout tab
  // sends the rest of a very large event)
  const refundEveryone = () => {
    let sentTo = 0;
    event.run(
      "Refund",
      async () => {
        if (!client) throw new Error("The network could not be read. Send the refunds on the Payout tab.");
        const stakers = (await client.readContract({
          address: info.contract,
          abi: presenceEventAbi,
          functionName: "stakers",
        })) as readonly Address[];
        const owed = await Promise.all(
          stakers.map((a) =>
            client.readContract({
              address: info.contract,
              abi: presenceEventAbi,
              functionName: "claimable",
              args: [a],
            }),
          ),
        );
        const due = stakers.filter((_, i) => {
          const [amount, eth] = owed[i] as readonly [bigint, bigint];
          return amount > 0n || eth > 0n;
        });
        if (!due.length) throw new Error("Every guest has already taken their deposit back. Nothing was sent.");
        const batch = due.slice(0, BATCH_SIZE);
        sentTo = batch.length;
        return tx.distribute(info.contract, batch);
      },
      () =>
        `Every deposit was sent back (${sentTo} ${sentTo === 1 ? "guest" : "guests"}). A wallet that refused its payment keeps it on the guest page, and the Payout tab shows anyone still owed.`,
      undefined,
      undefined,
      { pending: "Sending every deposit back… Waiting for confirmation." },
    );
  };
  return (
    <div className="flex flex-col gap-6" data-testid="overview">
      <div className="flex flex-col gap-1">
        <h2 className="kb-h1">Overview</h2>
        {deadline && <p className="og-lede">{deadline}</p>}
      </div>
      <GlassCard as="section" className="og-card" data-testid="next-step">
        {event.isOwner && phase === "Challenge window" && (
          <div className="og-duty" data-testid="tell-guests" data-added={toldGuests || undefined}>
            <p className="og-duty-title">Tell your guests the list is posted</p>
            <p className="og-note">
              {`Guests left off have until ${when(info.challengeEndsAt)} to challenge, and nobody else tells them. On Luma, open your event, then Blasts, and send this to everyone going:`}
            </p>
            <div className="og-linkbox">
              <code className="og-luma-text">{guestMessage}</code>
              <CopyButton value={guestMessage} label="Copy message" onCopied={() => setToldGuests(true)} />
            </div>
          </div>
        )}
        {reminder && (
          <div className="og-duty" data-testid="calendar-reminder" data-added={reminded === reminder.kind || undefined}>
            <p className="og-duty-title">{reminder.title}</p>
            <p className="og-note">{reminder.note}</p>
            {/* the person's own calendar opens with the entry filled in; the file is only for Apple and others */}
            {reminder.entries.map((entry) => (
              <div key={entry.uid} className="og-cal-row">
                {reminder.entries.length > 1 && <span className="og-label">{entry.label}</span>}
                <div className="og-cal-btns">
                  <a
                    className="kb-btn"
                    href={googleCalendarUrl(entry)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={markReminded}
                  >
                    Add to Google Calendar
                  </a>
                  <a
                    className="kb-btn is-quiet"
                    href={outlookCalendarUrl(entry)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={markReminded}
                  >
                    Outlook
                  </a>
                </div>
              </div>
            ))}
            <button
              type="button"
              className="kb-link kb-tap og-cal-file"
              onClick={() => {
                downloadReminder(reminder.entries, reminder.file);
                markReminded();
              }}
            >
              Apple Calendar or another app: download the calendar file
            </button>
            {reminded === reminder.kind && (
              <p className="og-note" role="status">
                Check that the reminder is saved in your calendar.
              </p>
            )}
          </div>
        )}
        <span className="og-kicker">{step.done ? "Status" : "Next"}</span>
        <div className="flex flex-col gap-1">
          <h2 className="og-h2">{step.title}</h2>
          <p className="og-lede">{step.detail}</p>
        </div>
        {booking && (
          <div className="flex flex-col gap-2" data-testid="guest-link">
            <span className="og-label">Guest link</span>
            <div className="og-linkbox">
              <code title={guestLink} className={linkCopyFailed ? "kb-select" : undefined}>
                {guestLink}
              </code>
              <CopyButton value={guestLink} label="Copy guest link" onFailed={() => setLinkCopyFailed(true)} />
            </div>
            {linkCopyFailed && (
              <p role="status" className="og-note">
                Could not copy. Press and hold the link to copy.
              </p>
            )}
          </div>
        )}
        {phase === "Deposits open" && (
          <ol className="og-steps" aria-label="Set up Luma">
            <li className="og-step" data-testid="luma-description">
              <span className="og-step-n">1</span>
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                <span>Put these lines in your Luma event&apos;s description:</span>
                <span className="og-linkbox">
                  <code className="og-luma-text">{lumaDescription(guestLink)}</code>
                  <CopyButton value={lumaDescription(guestLink)} label="Copy description lines" />
                </span>
              </span>
            </li>
            {LUMA_SETUP.map((text, i) => (
              <li key={text} className="og-step">
                <span className="og-step-n">{i + 2}</span>
                <span>{text}</span>
              </li>
            ))}
            <li className="og-step">
              <span className="og-step-n">!</span>
              <span>
                On the event day, check in every guest on Luma: only checked-in guests count as verified attendees.
              </span>
            </li>
          </ol>
        )}
        {step.tab && step.action && (
          <div className="og-actions">
            <Link
              href={`${paths.organiseEvent.getHref(address, undefined, step.tab)}${step.tab === "guests" ? "#check" : ""}`}
              className="kb-btn"
              data-testid="next-action"
              prefetch
              onClick={() => window.scrollTo({ top: 0 })}
            >
              {step.action}
            </Link>
          </div>
        )}
        {booking && (
          <p className="og-note">
            Bookmark this organiser page. If you lose it, open{" "}
            <Link href={paths.organise.getHref()} className="kb-link kb-tap">
              Manage your events
            </Link>{" "}
            and connect the wallet that you created this event with.
          </p>
        )}
      </GlassCard>
      {/* the counts and the event's details: side by side on a wide screen, one after the other on a phone */}
      <div className="og-overview-cols">
        {/* the same opening as the details column (a heading, then the rows), so the two columns line up */}
        <section className="flex flex-col gap-2">
          <h2 className="og-h2">At a glance</h2>
          <Figures
            big
            testId="counts"
            rows={[
              refunding
                ? {
                    label: "Deposits not yet withdrawn",
                    value: <NumberPop value={String(info.stakerCount + refusedLeft)} still />,
                  }
                : { label: "Deposits", value: <NumberPop value={String(info.stakerCount)} still /> },
              ...(refunding && record.data ? [{ label: "Deposits made", value: String(deposited) }] : []),
              {
                // only a closed list is confirmed: before that the names are saved, and more can still be added
                label:
                  info.phase === 0
                    ? phase === "Past the deadline"
                      ? "On the list (never closed)"
                      : "On the list"
                    : "Confirmed attendees",
                value:
                  info.phase === 3 || (info.phase === 0 && info.attendeeCount === 0) ? (
                    "—"
                  ) : (
                    <NumberPop value={String(info.attendeeCount)} still />
                  ),
              },
              { label: "Open challenges", value: <NumberPop value={String(open)} still /> },
              ...(lapsed > 0 ? [{ label: "To be added at release", value: String(lapsed) }] : []),
              // what the contract still holds for guests: shares not yet taken plus refunds and payments still owed
              // (shares are rounded down, so it may read "≈")
              {
                label: info.phase === 2 ? "Still to pay out" : "Deposits held",
                value: assetText(info.reservedPool, info),
                // a turned-away guest's refused refund (and, after the release, a share a wallet refused) stays in the
                // contract until it is withdrawn: every part of the figure is named
                note: heldNote(),
              },
            ]}
          />
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="og-h2">Event details</h2>
          {zoneNote && (
            <p className="og-note" data-testid="zone-note">
              {zoneNote}
            </p>
          )}
          <Figures
            rows={[
              { label: "Deposit", value: exactAssetText(info.depositAmount, info) },
              { label: "Capacity", value: info.capacity ? String(info.capacity) : "No limit" },
              { label: startLabel, value: when(info.eventStart) },
              // a cancelled event has no deadline left to meet: it shows its cancellation instead
              { label: endLabel, value: when(info.eventEnd) },
              cancelled
                ? {
                    label: "Cancelled",
                    value: record.data?.cancelled ? (
                      <>
                        {cancelledAt !== undefined && (
                          <>
                            {when(cancelledAt)}
                            {" · "}
                          </>
                        )}
                        <TxLink tx={record.data.cancelled.tx} testId="cancel-tx" />
                      </>
                    ) : (
                      "—"
                    ),
                  }
                : info.phase >= 1
                  ? {
                      // the list was closed when the challenge window opened
                      label: "Attendance confirmed",
                      value: (
                        <>
                          {when(info.challengeEndsAt - info.challengePeriod)}
                          {record.data?.listClosed && (
                            <>
                              {" · "}
                              <TxLink tx={record.data.listClosed.tx} testId="overview-list-closed-tx" />
                            </>
                          )}
                        </>
                      ),
                    }
                  : phase === "Ended"
                    ? { label: "Attendance", value: "Nothing to confirm (no deposits)" }
                    : {
                        label:
                          phase === "Past the deadline"
                            ? "Deadline to confirm who came (missed)"
                            : "Confirm who came by",
                        value: when(info.claimDeadline),
                      },
              // the payout release (anyone can send it): its transaction, once the record is read
              ...(!cancelled && info.phase === 2
                ? [
                    {
                      label: "Payouts released",
                      value: record.data?.released ? (
                        <>
                          {releasedAt !== undefined && (
                            <>
                              {when(releasedAt)}
                              {" · "}
                            </>
                          )}
                          <TxLink tx={record.data.released.tx} testId="overview-released-tx" />
                        </>
                      ) : (
                        "—"
                      ),
                    },
                  ]
                : []),
              // each handover of the event to another organiser wallet, in chain order
              ...(record.data?.handovers ?? []).map((h) => ({
                label: "Organiser changed",
                value: (
                  <span data-testid="overview-handover">
                    <Addr address={h.from} /> → <Addr address={h.to} /> · <TxLink tx={h.tx} />
                  </span>
                ),
              })),
              ...(info.pendingOwner && info.pendingOwner.toLowerCase() !== zeroAddress
                ? [
                    {
                      label: "Handover offered",
                      value: (
                        <span data-testid="overview-pending-owner">
                          To <Addr address={info.pendingOwner} />, not accepted yet
                          {offer && (
                            <>
                              {" "}
                              · <TxLink tx={offer.tx} />
                            </>
                          )}
                        </span>
                      ),
                    },
                  ]
                : []),
              { label: "Disputes", value: court },
            ]}
          />
        </section>
      </div>
      {canCancel && (
        <section className="og-danger flex flex-col gap-2" data-testid="danger-zone">
          <h2 className="og-h2">Cancel the event</h2>
          <p className="og-note">{cancelNote}</p>
          <div>
            <GradientButton className="is-quiet" isDisabled={event.busy} onPress={() => setCancel(true)}>
              Cancel the event
            </GradientButton>
          </div>
        </section>
      )}
      <Messages event={event} />
      {cancel && canCancel && (
        <ConfirmDialog
          isOpen
          title="Cancel the event"
          intro={cancelNote}
          words={[TYPED_WORDS.cancel]}
          figures={[{ label: "Guests with deposits", value: String(info.stakerCount) }]}
          action="Cancel the event"
          busy={event.busy}
          error={null}
          onClose={() => setCancel(false)}
          onConfirm={() => {
            setCancel(false);
            event.run(
              "Cancel",
              () => tx.cancel(info.contract),
              hasDeposits
                ? `The event is cancelled. Confirm the next transaction in your wallet to send every deposit back.${lumaCancel}`
                : `The event is cancelled. No guest has a deposit to return.${lumaCancel}`,
              // her rule: a cancelled event gives every deposit back at once, so the refunds follow the cancel
              hasDeposits ? () => setTimeout(refundEveryone, 0) : undefined,
              {
                NotOpen:
                  "The event was already cancelled, or its attendance list was closed, perhaps from another tab or device. Nothing was sent. The page above updates once that is confirmed.",
                TooLate:
                  "The deadline to confirm who came has passed, so the event can no longer be cancelled. Nothing was sent.",
              },
            );
          }}
        />
      )}
    </div>
  );
}
