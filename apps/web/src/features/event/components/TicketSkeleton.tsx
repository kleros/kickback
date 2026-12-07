import { GlassCard } from "@/components/ui/GlassCard";

import type { EventCard } from "../operations/openGraph";

/**
 * The ticket's footprint while the event loads, so nothing below it moves. With the server's read of the event
 * (`card`), its name, date and deposit show straight away; the button stays a placeholder until the live read says
 * what the guest can do. The page below keeps at least a screen's height, so the footer never shows and then jumps.
 */
export function TicketSkeleton({ card }: { card?: EventCard }) {
  const amount = card?.amount;
  const unit = card?.unit;
  return (
    <div
      className="ev-layout"
      aria-busy="true"
      aria-label="Loading the event"
      style={{ minHeight: "calc(100dvh - var(--kb-header-h, 64px))" }}
    >
      {/* the loaded page's left column, so the card does not move when the event arrives */}
      <div className="kb-narrow ev-side">
        {card ? (
          <div className="ev-head">
            <h1 className="ev-title">
              <bdi>{card.title}</bdi>
            </h1>
            <p className="ev-when">{card.date}</p>
          </div>
        ) : (
          <div className="ev-head">
            <div className="kb-skel" style={{ height: 30, width: "60%", margin: "3px 0" }} />
            <div className="kb-skel" style={{ height: 16, width: "45%", marginTop: 10 }} />
          </div>
        )}
        <GlassCard as="section" className="kb-ticket" data-testid="ticket-skeleton">
          <div className="tk-label">
            <div className="kb-skel" style={{ height: 12, width: 120 }} />
          </div>
          {amount && unit ? (
            <div
              className="tk-hero"
              style={{ ["--n" as string]: [...amount].length, ["--u" as string]: [...unit].length }}
            >
              <span className={amount.length > 10 ? "tk-amount is-precise" : "tk-amount"}>{amount}</span>
              <span className="tk-unit">{unit}</span>
            </div>
          ) : (
            <div className="tk-hero">
              <div className="kb-skel" style={{ height: 40, width: 140 }} />
            </div>
          )}
          <hr className="tk-hair" />
          <div className="tk-slot">
            <div className="kb-skel" style={{ height: 12, width: 150 }} />
          </div>
          <div className="tk-btn">
            <div className="kb-skel" style={{ height: 52, borderRadius: 14 }} />
          </div>
          <div className="tk-foot" />
          <div className="tk-verified" style={{ height: 45 }} />
        </GlassCard>
      </div>
    </div>
  );
}
