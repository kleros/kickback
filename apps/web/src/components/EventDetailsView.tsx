"use client";

import Image from "next/image";
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";

import { mapEmbedUrl } from "@kickback/core";

import { GlassCard } from "@/components/ui/GlassCard";
import { ExternalIcon } from "@/components/ui/icons";

import { shortenAddress } from "@/utils/address";

import {
  mapsLink,
  venueMap,
  visibleLink,
  type EventDescription,
  type EventDetailsData,
  type EventLink,
  type RegistrationPreview,
} from "@/lib/event-details";
import { blocksText, openingBlocks, openingText, type LumaBlock, type LumaInline, type LumaVenue } from "@/lib/luma";

export interface EventDetailsProps {
  details: EventDetailsData;
  description: EventDescription;
  coverUrl?: string;
  links: EventLink[];
  preview?: RegistrationPreview;
  tint?: string;
  /** The event is over: the Luma card points to the event page, not to registration. */
  ended?: boolean;
  /** Called with the cover once it has loaded (to take its colour). */
  onCoverLoad?: (image: HTMLImageElement) => void;
  /** Luma's details are still loading: the poster's place is held, so the Luma card below does not jump. */
  pendingPoster?: boolean;
  /** Luma's description does not link to this deposit page: its details are hidden and the organiser is shown. */
  notLinked?: { organiser: string; href?: string };
}

/**
 * A run of Luma's text: a link opens Luma's target in a new tab, with its domain shown after the organiser's words
 * (as the extra-link chips do), so the words cannot hide where it goes; never HTML.
 */
function Run({ run }: { run: LumaInline }) {
  let node: ReactNode = run.text;
  if (run.italic) node = <em>{node}</em>;
  if (run.bold) node = <strong>{node}</strong>;
  const safe = run.href ? visibleLink(run.href) : null;
  return safe ? (
    <a className="kb-link" href={safe.href} target="_blank" rel="noopener noreferrer nofollow">
      {node} <span className="ed-domain">({safe.domain})</span>
    </a>
  ) : (
    node
  );
}

/** The Luma page does not link back here: say so, and show the organiser's wallet in full on tap. */
function NotLinkedNote({ organiser, href }: { organiser: string; href?: string }) {
  const short = shortenAddress(organiser);
  return (
    <div className="ev-warning" role="note" data-testid="luma-not-linked">
      <p>
        <strong>This Luma page does not link back here.</strong>
      </p>
      <p>Its details are not shown.</p>
      <p>
        Organiser{" "}
        {href ? (
          <a
            className="kb-link"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            title={organiser}
            aria-label={`Organiser wallet ${organiser} (opens the block explorer in a new tab)`}
          >
            <code>{short}</code>
          </a>
        ) : (
          <code title={organiser}>{short}</code>
        )}
      </p>
    </div>
  );
}

/** Paragraphs, headings, and neighbouring list items in one list. */
function Blocks({ blocks }: { blocks: LumaBlock[] }) {
  const groups: (LumaBlock | LumaBlock[])[] = [];
  for (const block of blocks) {
    const last = groups[groups.length - 1];
    if (block.kind === "li") {
      // a numbered list and a bulleted one next to each other stay two lists
      if (Array.isArray(last) && !!last[0]!.ordered === !!block.ordered) last.push(block);
      else groups.push([block]);
    } else groups.push(block);
  }
  const runs = (block: LumaBlock) => block.content.map((run, i) => <Run key={i} run={run} />);
  return (
    <>
      {groups.map((group, i) =>
        Array.isArray(group) ? (
          group[0]!.ordered ? (
            <ol key={i}>
              {group.map((item, j) => (
                <li key={j}>{runs(item)}</li>
              ))}
            </ol>
          ) : (
            <ul key={i}>
              {group.map((item, j) => (
                <li key={j}>{runs(item)}</li>
              ))}
            </ul>
          )
        ) : group.kind === "h" ? (
          <h3 key={i}>{runs(group)}</h3>
        ) : (
          <p key={i}>{runs(group)}</p>
        ),
      )}
    </>
  );
}

/** Only the description's opening paragraph, shown in full: the whole story stays on Luma. */
function Description({ description }: { description: EventDescription }) {
  return typeof description === "string" ? (
    <div className="ed-description">
      <p>{description}</p>
    </div>
  ) : (
    <div className="ed-description is-rich">
      <Blocks blocks={description} />
    </div>
  );
}

/**
 * Google's map of the venue, loaded only when the guest asks for it: until then nothing is sent to Google (not the
 * guest's IP address, not the venue).
 */
function MapFrame({ title, src }: { title: string; src: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [src]);
  return shown ? (
    <iframe
      title={title}
      src={src}
      loading="lazy"
      sandbox="allow-scripts allow-same-origin allow-popups"
      referrerPolicy="no-referrer"
    />
  ) : (
    <button type="button" className="kb-link kb-tap ed-show-map" onClick={() => setShown(true)} data-testid="show-map">
      Show map
    </button>
  );
}

/** The venue as Luma shows it: the address and its map, only the area, or "Online". */
function LumaPlace({ venue }: { venue: LumaVenue }) {
  let map: string | null = null;
  try {
    map = venue.mapQuery ? mapEmbedUrl(venue.mapQuery) : null;
  } catch {
    map = null;
  }
  const open = venue.mapQuery ? mapsLink(venue.mapQuery) : null;
  return (
    <GlassCard as="section" className="ed-venue" data-testid="event-venue">
      <h3>Venue</h3>
      {venue.title && (
        <p className="ed-venue-name">
          <strong>{venue.title}</strong>
        </p>
      )}
      <p>{venue.place}</p>
      {venue.guestsOnly && <p className="ed-label">The exact address is on Luma, for registered guests.</p>}
      {venue.online && <p className="ed-label">The link to join is on Luma, for registered guests.</p>}
      {map && <MapFrame title={`Map of ${venue.title ?? venue.place}`} src={map} />}
      {open && (
        <a className="kb-link kb-tap ed-maps" href={open} target="_blank" rel="noopener noreferrer">
          Open in Maps <ExternalIcon size={14} aria-hidden="true" />
        </a>
      )}
    </GlassCard>
  );
}

/** A host's picture, left out when it cannot load (no empty circle). */
function Avatar({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  // stable: next/image sets the src again whenever its onError changes
  const drop = useCallback(() => setFailed(true), []);
  if (failed) return null;
  return (
    <Image
      className="ed-avatar"
      src={src}
      alt=""
      width={20}
      height={20}
      unoptimized
      loading="lazy"
      decoding="async"
      fetchPriority="low"
      onError={drop}
    />
  );
}

function Venue({ where }: { where: string }) {
  const url = venueMap(where);
  return (
    <GlassCard as="section" className="ed-venue">
      <h3>Venue</h3>
      <p>{where}</p>
      {url && <MapFrame title={`Map of ${where}`} src={url} />}
    </GlassCard>
  );
}

export function EventDetailsView({
  details,
  description,
  coverUrl,
  links,
  preview,
  tint,
  ended,
  onCoverLoad,
  pendingPoster = false,
  notLinked,
}: EventDetailsProps) {
  // a cover that cannot load (too large for the proxy, Luma slow) is dropped: the poster keeps its title and date
  const [coverFailed, setCoverFailed] = useState(false);
  useEffect(() => setCoverFailed(false), [coverUrl]);
  const showCover = !!coverUrl && !coverFailed;
  // stable: next/image sets the src again (a new request on a slow phone) whenever its onError changes
  const dropCover = useCallback(() => setCoverFailed(true), []);
  const shown = visibleLink(details.link);
  // only a Luma page is ever linked (defence in depth: the caller passes the Luma link only)
  const isLuma = !!shown && /^(?:www\.)?(?:lu\.ma|luma\.com)$/.test(shown.domain);
  const registration = isLuma ? shown : null;
  const title = details.title ?? details.name;
  // only the opening paragraph: Luma descriptions are long, and the rest is one tap away on Luma
  const opening = typeof description === "string" ? openingText(description) : openingBlocks(description);
  const hasDescription = typeof opening === "string" ? !!opening : !!blocksText(opening).trim();
  if (
    !title &&
    !details.when &&
    !details.where &&
    !details.venue &&
    !details.hosts.length &&
    !registration &&
    !hasDescription &&
    !showCover &&
    !links.length &&
    !notLinked
  )
    return null;
  return (
    <section
      className="ed-section"
      aria-label="Event details"
      data-testid="event-details"
      style={{ "--ed-tint": tint } as CSSProperties}
    >
      <div className="kb-narrow ed-content">
        {notLinked && <NotLinkedNote {...notLinked} />}
        {coverUrl && (title || details.when || showCover) && (
          <GlassCard as="header" className="ed-poster">
            {coverUrl && !coverFailed && (
              <Image
                className="ed-cover"
                src={coverUrl}
                alt=""
                width={800}
                height={800}
                unoptimized
                loading="lazy"
                decoding="async"
                fetchPriority="low"
                onLoad={(e) => onCoverLoad?.(e.currentTarget)}
                onError={dropCover}
              />
            )}
            <div className="ed-poster-text">
              {title && <h2>{title}</h2>}
              {details.when && <p>{details.when}</p>}
            </div>
          </GlassCard>
        )}
        {pendingPoster && !coverUrl && (
          <GlassCard as="header" className="ed-poster" aria-hidden data-testid="poster-placeholder">
            <div className="ed-cover kb-skel" />
            <div className="ed-poster-text">
              <div className="kb-skel" style={{ height: 30, width: "70%" }} />
              <div className="kb-skel" style={{ height: 16, width: "50%", marginTop: 14 }} />
            </div>
          </GlassCard>
        )}
        {!title && !coverUrl && details.when && <p>{details.when}</p>}
        {hasDescription && <Description description={opening} />}
        {details.hosts.length > 0 && (
          <div className="ed-hosts" aria-label="Hosts">
            <span className="ed-label">Hosted by</span>
            {details.hosts.map((host, i) => (
              <span className="kb-chip" key={i}>
                {host.avatar && <Avatar key={host.avatar} src={host.avatar} />}
                <bdi>{host.name}</bdi>
              </span>
            ))}
            {(details.moreHosts ?? 0) > 0 &&
              (registration ? (
                <a
                  className="kb-chip"
                  href={registration.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${details.moreHosts} more ${details.moreHosts === 1 ? "host" : "hosts"} on Luma (opens in a new tab)`}
                >
                  +{details.moreHosts} more
                </a>
              ) : (
                <span className="kb-chip">+{details.moreHosts} more</span>
              ))}
          </div>
        )}
        {registration && (
          <GlassCard className="ed-registration" interactive>
            <a
              href={registration.href}
              target="_blank"
              rel="noopener noreferrer"
              className="ed-preview"
              aria-label={`${preview?.title || "Luma event page"} (opens Luma in a new tab)`}
            >
              {preview?.image && (
                <Image
                  src={preview.image}
                  alt=""
                  width={960}
                  height={540}
                  unoptimized
                  loading="lazy"
                  decoding="async"
                  fetchPriority="low"
                />
              )}
              <span className="ed-preview-text">
                <span className="ed-label">{preview?.siteName || (ended ? "Event" : "Registration")}</span>
                <strong>
                  {preview?.title || "Luma event page"} <ExternalIcon size={14} aria-hidden="true" />
                </strong>
                <span className="ed-domain">{registration.domain}</span>
              </span>
            </a>
          </GlassCard>
        )}
        {details.venue ? (
          <LumaPlace venue={details.venue} />
        ) : (
          details.where && <Venue key={details.where} where={details.where} />
        )}
        {links.length > 0 && (
          <div className="ed-links" aria-label="Extra links">
            {links.map((link, i) => {
              const safe = visibleLink(link.url);
              return (
                safe && (
                  <a className="kb-chip kb-link" key={i} href={safe.href} target="_blank" rel="noopener noreferrer">
                    {link.label} <span className="ed-domain">{safe.domain}</span>
                  </a>
                )
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
