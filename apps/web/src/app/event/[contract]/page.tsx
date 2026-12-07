import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { EventScreen } from "@/features/event";
import { eventCardMetadata, GENERIC_EVENT_CARD } from "@/features/event/operations/openGraph";
import { serverEventCard } from "@/features/event/operations/serverEventCard";

import { cleanEventParam, decodeParam } from "@/lib/eventParam";

import { paths } from "@/config/paths";

export async function generateMetadata({ params }: { params: { contract: string } }): Promise<Metadata> {
  const contract = cleanEventParam(params.contract);
  return eventCardMetadata(await serverEventCard(contract), contract);
}

export default async function EventPage({
  params,
  searchParams,
}: {
  params: { contract: string };
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const fromParam = searchParams.from;
  const from = Array.isArray(fromParam) ? fromParam[0] : fromParam;
  const contract = cleanEventParam(params.contract);
  // a link copied with a trailing space or full stop opens the event, under its clean address
  if (contract !== decodeParam(params.contract)) redirect(paths.event.getHref(contract, from));
  // the event's name, date and deposit in the first HTML (the same cached read as the link card's): a guest on slow
  // wifi sees them while the wallet code loads; a refused or unread event gets nothing, and the page says why later
  const card = await serverEventCard(contract);
  return <EventScreen contract={contract} from={from} initial={card === GENERIC_EVENT_CARD ? undefined : card} />;
}
