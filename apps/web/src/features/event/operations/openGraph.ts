import { amountText, displayName, isAddressStrict, readEvent } from "@kickback/core";
import { formatUnits } from "viem";

import { PROTOCOL } from "@/config/protocol";

import { eventDateText } from "../model/when";

export interface EventCard {
  title: string;
  date: string;
  deposit: string;
  /** The deposit as the ticket shows it: the exact amount, and its unit ("0.02", "ETH"). Only on an event's card. */
  amount?: string;
  unit?: string;
}

export const GENERIC_EVENT_CARD: EventCard = {
  title: "Kickback",
  date: "Show up. Get your deposit back.",
  deposit: "Refundable event deposits",
};

/** The link card for an event: only events this site's factory created get their own. */
export async function readEventCard(
  client: Parameters<typeof readEvent>[0],
  contract: string,
  protocol = PROTOCOL,
  /** The event's time zone from its Luma page, when known: the contract stores none. */
  zoneOf?: (lumaUrl: string) => Promise<string | null>,
): Promise<EventCard> {
  try {
    if (!isAddressStrict(contract) || !protocol) return GENERIC_EVENT_CARD;
    const event = await readEvent(client, contract, protocol);
    const zone = event.url && zoneOf ? await zoneOf(event.url).catch(() => null) : null;
    return {
      title: displayName(event.name, `${event.contract.slice(0, 6)}…${event.contract.slice(-4)}`),
      date: cardDate(event.eventStart, zone),
      deposit: `Refundable deposit ${amountText(event.depositAmount, event)}`,
      amount: formatUnits(event.depositAmount, event.decimals),
      unit: event.symbol,
    };
  } catch {
    return GENERIC_EVENT_CARD;
  }
}

/**
 * The day on the event's own clock ("Tue 8 Dec 2026") when its Luma page names the time zone. Without one, the full
 * time in UTC ("Tue 8 Dec 2026, 12:30 UTC"): a day alone in UTC can be the day before or after the event's own.
 */
export function cardDate(unix: number, zone: string | null): string {
  if (zone) {
    try {
      return eventDateText(unix, null, zone).split(",")[0]!;
    } catch {
      // an unknown zone name: fall back to UTC
    }
  }
  return eventDateText(unix, null, "UTC");
}

export function eventCardMetadata(card: EventCard, contract: string) {
  const title = card === GENERIC_EVENT_CARD ? "Kickback" : `${card.title} | Kickback`;
  const description = [card.title, card.date, card.deposit].map((s) => s.replace(/[.!?]+$/, "")).join(". ") + ".";
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website" as const,
      images: [
        {
          url: `/event/${encodeURIComponent(contract)}/opengraph-image`,
          width: 1200,
          height: 630,
          alt: card.title,
        },
      ],
    },
  };
}
