import { eventDateText, rangeText, type EventClock } from "../model/when";

export function EventHead({
  name,
  eventStart,
  eventEnd,
  clock,
}: {
  name: string;
  eventStart: number;
  eventEnd?: number;
  clock: EventClock | null;
}) {
  return (
    <div className="ev-head">
      <h1 className="ev-title">
        <bdi>{name}</bdi>
      </h1>
      <p className="ev-when">
        <time dateTime={new Date(eventStart * 1000).toISOString()} data-testid="event-when">
          {eventEnd ? rangeText(eventStart, eventEnd, clock) : eventDateText(eventStart, clock)}
        </time>
      </p>
    </div>
  );
}
