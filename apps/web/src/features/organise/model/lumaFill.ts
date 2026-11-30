import { MAX_NAME } from "@kickback/core";

import type { LumaDetails } from "@/lib/luma";

import { currentZoneName, wallClockText } from "./zone";

/** The form fields "Fill from Luma" reads and writes. */
export interface FillForm {
  name: string;
  start: string;
  end: string;
  zone: string;
  /** "1" once the organiser has set the dates or the zone. */
  datesTyped: string;
}

// eslint-disable-next-line no-control-regex -- control characters are exactly what is matched
const CONTROL_CHARS = /[\u0000-\u001f\u007f]+/g;

/** The longest start of `name` that fits the contract's limit (in bytes), cut between characters. */
function fitName(name: string): string {
  const chars = [...name];
  while (chars.length && new TextEncoder().encode(chars.join("")).length > MAX_NAME) chars.pop();
  return chars.join("").trim();
}

/**
 * What "Fill from Luma" puts in the form: the name when it is empty, and the dates and time zone while the
 * organiser has not set them (the zone only when this browser knows it). Null when there is nothing to fill.
 */
export function lumaFill(form: FillForm, luma: LumaDetails, zones: string[]): Partial<FillForm> | null {
  const fill: Partial<FillForm> = {};
  if (!form.name.trim() && luma.name) fill.name = fitName(luma.name.replace(CONTROL_CHARS, " "));
  if (!form.datesTyped && luma.startAt !== null && luma.endAt !== null && luma.endAt > luma.startAt) {
    const lumaZone = luma.timezone ? currentZoneName(luma.timezone) : null;
    const fromLuma = !!lumaZone && zones.includes(lumaZone);
    const zone = fromLuma ? lumaZone : form.zone;
    const start = wallClockText(luma.startAt, zone);
    const end = wallClockText(luma.endAt, zone);
    // the zone is filled only when it came from Luma: otherwise the form keeps its own, and the dates are in it
    if (start && end) Object.assign(fill, { start, end }, fromLuma ? { zone } : {});
  }
  return Object.keys(fill).length ? fill : null;
}
