"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { visibleLink, type EventDetailsData, type RegistrationPreview } from "@/lib/event-details";
import type { LumaDetails } from "@/lib/luma";
import { isLumaEventUrl } from "@/lib/luma";
import { publicLuma, useLumaDetails } from "@/lib/useLumaDetails";

import type { KickbackEvent } from "../api/useEvent";
import { imageColour } from "../info/presentation";
import { contractTint } from "../model/eventDetails";
import { eventDateText, rangeText } from "../model/when";

/** The event as the contract describes it: its name, dates and link. */
export function eventDetails(event: KickbackEvent): EventDetailsData {
  return {
    title: event.eventName,
    name: event.eventName,
    when: eventDateText(event.eventStart, event.clock),
    where: null,
    hosts: [],
    // Luma is the only registration place: a link stored straight on the factory to any other site never shows
    link: event.lumaUrl ?? null,
  };
}

/**
 * What the details section shows. Without public Luma details (loading, an error, a private event) only the Luma
 * card: the head above already shows the name and date. With them, Luma's cover, description, hosts and venue,
 * under the contract's own name and dates (the deposit rules follow the contract, never Luma).
 */
export function detailsModel(event: KickbackEvent, luma: LumaDetails | null) {
  const base = eventDetails(event);
  if (!luma)
    return {
      details: { ...base, title: null, when: null },
      description: "" as const,
      links: [],
      coverUrl: undefined,
      preview: undefined,
    };
  // one picture of the event: Luma's social card repeats the cover, so it shows only when there is no cover
  const preview: RegistrationPreview = {
    title: luma.name ?? "",
    siteName: "Luma",
    image: luma.cover ? null : luma.social,
  };
  return {
    details: {
      ...base,
      when: event.eventEnd
        ? rangeText(event.eventStart, event.eventEnd, event.clock)
        : eventDateText(event.eventStart, event.clock),
      venue: luma.venue,
      hosts: luma.hosts,
      moreHosts: luma.moreHosts,
    },
    description: luma.description,
    links: [],
    coverUrl: luma.cover ?? undefined,
    preview,
  };
}

export function useEventDetails(event: KickbackEvent) {
  const link = visibleLink(event.lumaUrl)?.href ?? null;
  const query = useLumaDetails(link);
  const luma = publicLuma(query.data);
  // Luma's details are on their way: the poster's place is kept above the Luma card, so it is not pushed away later
  const pendingPoster = isLumaEventUrl(link) && query.isPending && query.fetchStatus !== "idle";
  const model = useMemo(() => detailsModel(event, luma), [event, luma]);
  const tint = contractTint(event.contract);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--kb-route-tint", tint);
    return () => {
      root.style.removeProperty("--kb-route-tint");
    };
  }, [tint]);
  // the poster's panel takes the cover's colour once the cover has loaded (no extra download for it)
  const [coverTint, setCoverTint] = useState<string | null>(null);
  const onCoverLoad = useCallback((image: HTMLImageElement) => setCoverTint(imageColour(image)), []);
  return { ...model, tint: (model.coverUrl && coverTint) || tint, onCoverLoad, pendingPoster };
}
