"use client";

import { useEffect, useRef, useState } from "react";

import { Refusal } from "@/components/Refusal";

import { DEFAULT_CHAIN, DEFAULT_CHAIN_ID } from "@/config/chains";
import { HOW_IT_WORKS_ID } from "@/config/paths";
import { courtName } from "@/config/protocol";

import { EventDetails } from "./EventDetails";
import { EventHead } from "./EventHead";
import { HowItWorks } from "./HowItWorks";
import { ReceiptExtras } from "./ReceiptExtras";
import { RedirectDialog } from "./RedirectDialog";
import { TicketCard } from "./TicketCard";
import { TicketSkeleton } from "./TicketSkeleton";
import { TimesWarning } from "./TimesWarning";
import {
  EventRefused,
  useBlockTime,
  useChainTime,
  useCreatedBlock,
  useEvent,
  useReleasedBlock,
  type KickbackEvent,
} from "../api/useEvent";
import { useDepositState } from "../hooks/useDepositState";
import { useReceiptShare } from "../hooks/useReceiptShare";
import { exactUnitsText } from "../model/depositState";
import { shareExample } from "../model/share";
import type { EventCard } from "../operations/openGraph";

const COURT = courtName(DEFAULT_CHAIN_ID);

function LoadedEvent({ event, from, offline }: { event: KickbackEvent; from?: string; offline?: boolean }) {
  const ticket = useRef<HTMLElement>(null);
  const share = useReceiptShare(event, from);
  const controller = useDepositState(event, from);
  // "Send it to another address": the card's claim or withdrawal, for a wallet that refuses the payment
  const [redirecting, setRedirecting] = useState(false);
  const redirectAction = controller.view.key === "withdraw" ? "withdraw" : "claim";
  // when payouts were released: the PayoutsReleased log's block time (left out while unknown, never guessed)
  const created = useCreatedBlock(event.contract, from === undefined ? undefined : Number(from));
  const releasedBlock = useReleasedBlock(event.contract, created.data, event.phase === 2).data;
  const releasedAt = useBlockTime(releasedBlock ?? undefined).data;
  const amount = exactUnitsText(event.depositAmount, event.decimals);
  // once the list is posted, the example uses it; once paid, the real share
  const listed = event.phase === 1 || event.phase === 2 ? event.attendeeCount : undefined;
  // open cases and challenges still waiting each take a share at the release, as the Payout tab counts them; a
  // waiting challenge past its answer time is decided (added at the release), so it is told apart
  const chainNow = controller.now;
  const ends = event.phase === 1 && chainNow !== undefined ? event.waitingAnswerEnds : undefined;
  const lapsed = ends ? ends.filter((t) => chainNow! > t).length : 0;
  const example = shareExample(
    event.depositAmount,
    event.stakerCount,
    event.phase === 2 ? event.payoutShare : undefined,
    listed,
    event.phase === 1 || event.phase === 2 ? event.openCases : 0,
    event.phase === 1 ? (ends ? ends.length - lapsed : event.waitingChallenges) : 0,
    event.capacity,
    event.phase === 1 || event.phase === 2 ? (event.ruledCases ?? 0) : 0,
    lapsed,
    // the challenge window is over: with nothing left open, the list can no longer change (unknown time: not yet)
    event.phase === 1 && chainNow !== undefined && !!event.challengeEndsAt && chainNow > event.challengeEndsAt,
  );

  // the fragment is set before the page has height; land on it once the section exists
  useEffect(() => {
    if (window.location.hash === `#${HOW_IT_WORKS_ID}`) document.getElementById(HOW_IT_WORKS_ID)?.scrollIntoView();
  }, []);

  const backToCard = () => {
    ticket.current?.scrollIntoView({ block: "center" });
    ticket.current?.querySelector<HTMLElement>(".tk-btn .kb-btn")?.focus({ preventScroll: true });
  };

  // one column on a phone and a tablet (the card first); from 1024px the card stays in view on the left while the
  // details and How it works scroll beside it
  return (
    <div className="ev-layout">
      <div className="kb-narrow ev-side">
        <EventHead name={event.eventName} eventStart={event.eventStart} eventEnd={event.eventEnd} clock={event.clock} />
        {offline && (
          <p className="ev-offline text-kb-text-2" role="status" data-testid="event-offline">
            Can&apos;t reach the network right now. This page updates when it&apos;s back.
          </p>
        )}
        <TicketCard
          ref={ticket}
          entrance
          view={controller.view}
          amount={amount}
          unit={event.symbol}
          actions={{ ...controller, redirect: () => setRedirecting(true) }}
          lumaUrl={event.lumaUrl}
          verified={{
            contract: event.contract,
            factory: event.factory,
            disputeResolver: event.disputeResolver,
            arbitrator: event.arbitrator,
            explorer: DEFAULT_CHAIN.blockExplorers?.default.url,
            court: COURT,
          }}
        />
        {/* under the card, so the card does not move when Luma answers */}
        <TimesWarning event={event} now={controller.now} />
        <ReceiptExtras view={controller.view} {...share} />
        {controller.wallet && (
          <RedirectDialog
            isOpen={redirecting && (controller.view.key === "claim" || controller.view.key === "withdraw")}
            onClose={() => setRedirecting(false)}
            action={redirectAction}
            amount={controller.view.amount ?? ""}
            unit={controller.view.unit || event.symbol}
            contract={event.contract}
            wallet={controller.wallet}
            busy={false}
            onSend={(to) => {
              setRedirecting(false);
              controller.sendTo(redirectAction, to);
            }}
          />
        )}
      </div>
      <div className="ev-main">
        <EventDetails key={event.contract} event={event} ended={controller.ended} />
        <HowItWorks
          amount={amount}
          unit={event.symbol}
          decimals={event.decimals}
          example={example}
          eventStart={event.eventStart}
          eventEnd={event.eventEnd}
          claimDeadline={event.claimDeadline}
          challengePeriod={event.challengePeriod}
          challengeEndsAt={event.challengeEndsAt}
          clock={event.clock}
          court={COURT}
          challengeFee={event.challengeDeposit}
          matchPeriod={event.matchPeriod}
          now={controller.now}
          phase={event.phase}
          openCases={event.openCases}
          ruledCases={event.ruledCases}
          challengeCount={event.challengeCount}
          casesSent={event.casesSent}
          releasedAt={releasedAt}
          heldAtEnd={event.heldAtEnd}
          onDeposit={backToCard}
          // a token's first step is the allowance: the closing button says what the card's button does
          ctaLabel={
            controller.view.key === "approve" ? `Allow ${amount} ${event.symbol}` : `Deposit ${amount} ${event.symbol}`
          }
          depositOpen={
            controller.depositOpen && ["rest", "nowallet", "connect", "approve", "ready"].includes(controller.view.key)
          }
        />
      </div>
    </div>
  );
}

export function EventScreen({ contract, from, initial }: { contract: string; from?: string; initial?: EventCard }) {
  const event = useEvent(contract);
  // the chain's time is read alongside the event, not after it: the card needs both before Connect is usable
  // (LoadedEvent's own read then finds it in the cache)
  useChainTime(DEFAULT_CHAIN_ID);

  // once the event has loaded, a failed refresh keeps it (and a deposit that is confirming) on screen with a note:
  // the full-page error is only for a first load that never answered
  if (event.data)
    return <LoadedEvent key={event.data.contract} event={event.data} from={from} offline={event.isRefetchError} />;
  if (event.error instanceof EventRefused) return <Refusal reason={event.error.reason} address={contract} />;
  if (event.error)
    return (
      <div className="kb-narrow">
        <p className="text-kb-text-2">The network did not answer. Reload the page to try again.</p>
      </div>
    );
  return <TicketSkeleton card={initial} />;
}
