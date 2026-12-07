"use client";

import { visibleLink } from "@/lib/event-details";
import { lumaBasics, useLumaDetails } from "@/lib/useLumaDetails";

import type { KickbackEvent } from "../api/useEvent";
import { timesWarning } from "../model/timesCheck";

/** Under the card:the start on chain is off Luma's (or equals the end), so guests can be turned away late. */
export function TimesWarning({ event, now }: { event: KickbackEvent; now?: number }) {
  // the same query as the details section (one request): a private event's start counts too
  const query = useLumaDetails(visibleLink(event.lumaUrl)?.href ?? null);
  const lines = timesWarning(event, lumaBasics(query.data)?.startAt, now);
  if (!lines) return null;
  return (
    <div className="ev-warning ev-times" role="note" data-testid="times-warning">
      {lines.map((line, i) => (
        <p key={i}>{i === 0 ? <strong>{line}</strong> : line}</p>
      ))}
    </div>
  );
}
