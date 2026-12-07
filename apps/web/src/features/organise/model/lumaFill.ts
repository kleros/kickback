import { MAX_NAME } from "@kickback/core";

import type { LumaBasics } from "@/lib/luma";

import { currentZoneName, wallClockText } from "./zone";

/** The form fields "Fill from Luma" reads and writes. */
export interface FillForm {
  name: string;
  start: string;
  end: string;
  zone: string;
  /** "1" once the organiser has set the dates or the zone; "luma" while they are Luma's. */
  datesTyped: string;
  /** The name as Luma gave it: while the name field still holds it, a new Luma link may replace it. */
  nameFromLuma?: string;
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
 * What the form takes from Luma when a Luma link is pasted: the name while the field is empty (or still holds Luma's
 * name), and the dates and time zone until the organiser sets them (the zone only when this browser knows it). Only
 * what would change; null when nothing would.
 */
export function lumaFill(form: FillForm, luma: LumaBasics, zones: string[]): Partial<FillForm> | null {
  const fill: Partial<FillForm> = {};
  const nameIsLumas = !form.name.trim() || (!!form.nameFromLuma && form.name === form.nameFromLuma);
  if (nameIsLumas && luma.name) {
    const name = fitName(luma.name.replace(CONTROL_CHARS, " "));
    if (name && name !== form.name) Object.assign(fill, { name, nameFromLuma: name });
  }
  if (form.datesTyped !== "1" && luma.startAt !== null && luma.endAt !== null && luma.endAt > luma.startAt) {
    const lumaZone = luma.timezone ? currentZoneName(luma.timezone) : null;
    const fromLuma = !!lumaZone && zones.includes(lumaZone);
    const zone = fromLuma ? lumaZone : form.zone;
    const start = wallClockText(luma.startAt, zone);
    const end = wallClockText(luma.endAt, zone);
    // the zone is filled only when it came from Luma: otherwise the form keeps its own, and the dates are in it
    if (start && end && (start !== form.start || end !== form.end || zone !== form.zone))
      Object.assign(fill, { start, end, datesTyped: "luma" }, fromLuma ? { zone } : {});
  }
  return Object.keys(fill).length ? fill : null;
}
