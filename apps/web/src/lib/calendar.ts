/** A reminder for the organiser's own calendar: built in the browser, nothing is sent anywhere. */
export interface CalendarReminder {
  /** Stable id, so adding the same reminder again updates it instead of doubling it. */
  uid: string;
  title: string;
  /** Unix seconds. */
  start: number;
  /** Unix seconds; the entry spans start → end. */
  end: number;
  description: string;
  url: string;
  /** When it falls, in a few words ("When the event ends"). */
  label?: string;
}

const stamp = (s: number) =>
  new Date(s * 1000)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** RFC 5545 text: backslash, semicolon, comma and line breaks (CRLF, LF or a bare CR) escaped. */
const esc = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
/** A value that is not text (a uid, a link): any line break dropped, so it cannot start a new property. */
const oneLine = (s: string) => s.replace(/[\r\n]/g, "");

/** Lines longer than 75 octets are folded, as calendars expect. */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      size = 0;
    }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/** An .ics file with each entry and an alert when it starts. */
export function calendarFile(entries: readonly CalendarReminder[], now = Math.floor(Date.now() / 1000)): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Kickback//Organiser reminder//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...entries.flatMap((r) => vevent(r, now)),
    "END:VCALENDAR",
    "",
  ]
    .map(fold)
    .join("\r\n");
}

function vevent(r: CalendarReminder, now: number): string[] {
  return [
    "BEGIN:VEVENT",
    `UID:${oneLine(r.uid)}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(r.start)}`,
    `DTEND:${stamp(Math.max(r.end, r.start + 60))}`,
    `SUMMARY:${esc(r.title)}`,
    `DESCRIPTION:${esc(`${r.description}\n\n${r.url}`)}`,
    `URL:${oneLine(r.url)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${esc(r.title)}`,
    "TRIGGER:PT0M",
    "END:VALARM",
    "END:VEVENT",
  ];
}

/** Hands the reminders to the browser as a file: opening it adds the entries to the calendar. */
export function downloadReminder(entries: readonly CalendarReminder[], fileName: string): void {
  const url = URL.createObjectURL(new Blob([calendarFile(entries)], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Google Calendar's own "add event" page, filled in: the person saves it there with one tap. */
export function googleCalendarUrl(r: CalendarReminder): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: r.title,
    dates: `${stamp(r.start)}/${stamp(Math.max(r.end, r.start + 60))}`,
    details: `${r.description}\n\n${r.url}`,
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** Outlook on the web's "new event" page, filled in. */
export function outlookCalendarUrl(r: CalendarReminder): string {
  const iso = (t: number) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const q = new URLSearchParams({
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: r.title,
    startdt: iso(r.start),
    enddt: iso(Math.max(r.end, r.start + 60)),
    body: `${r.description}\n\n${r.url}`,
  });
  return `https://outlook.live.com/calendar/0/deeplink/compose?${q.toString()}`;
}
