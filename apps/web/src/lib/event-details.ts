import { eventInfoLinkUrl, mapEmbedUrl } from "@kickback/core";

import type { LumaBlock, LumaVenue } from "./luma";

export function visibleLink(raw: string | null | undefined) {
  try {
    const href = eventInfoLinkUrl(raw);
    return { href, domain: new URL(href).hostname };
  } catch {
    return null;
  }
}

/** The place to search on the map: the "(planned: …)" part when the venue text is a sentence around it. */
export function mapQuery(where: string): string {
  return /\(planned:\s*(.+)\)\s*$/i.exec(where)?.[1]?.trim() || where;
}

export function venueMap(where: string | null) {
  try {
    return where ? mapEmbedUrl(mapQuery(where)) : null;
  } catch {
    return null;
  }
}

/** "Open in Maps": Google Maps' search link for the same place as the map. */
export function mapsLink(query: string): string | null {
  const value = query.trim();
  if (!value || value.length > 200 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(value)}`;
}

export interface RegistrationPreview {
  title: string;
  siteName: string;
  image: string | null;
}

/** What the details section shows about an event. */
export interface EventDetailsData {
  title: string | null;
  name: string | null;
  when: string | null;
  /** A venue typed as text (its map searches for it). */
  where: string | null;
  /** The venue as Luma shows it (public Luma events only). */
  venue?: LumaVenue | null;
  hosts: EventHost[];
  /** Hosts beyond those shown, as "+N more". */
  moreHosts?: number;
  /** The registration page. */
  link: string | null;
}

export interface EventHost {
  name: string;
  /** Through the site's image proxy. */
  avatar?: string | null;
}

/** A description: plain text, or Luma's paragraphs, headings and list items (never HTML). */
export type EventDescription = string | LumaBlock[];

export interface EventLink {
  label: string;
  url: string;
}
