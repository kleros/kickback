import { describe, expect, it } from "vitest";

import { calendarFile, googleCalendarUrl, outlookCalendarUrl } from "../calendar";

describe("calendar reminder", () => {
  const entry = {
    uid: "confirm-0xabc@kickback",
    title: "Kickback: confirm who came at Dinner, on chain; again",
    start: 1796131800, // Tue 1 Dec 2026, 13:30 UTC
    end: 1796135400,
    description: "Line one\nLine two",
    url: "https://kickback.kleros.io/organise/0xabc",
  };

  it("is one event in UTC with an alert when it starts", () => {
    const ics = calendarFile([entry], 1796100000);
    expect(ics).toContain("DTSTART:20261201T133000Z");
    expect(ics).toContain("DTEND:20261201T143000Z");
    expect(ics).toContain("TRIGGER:PT0M");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(calendarFile([entry, { ...entry, uid: "b" }], 1).match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });

  it("escapes commas, semicolons and line breaks", () => {
    const ics = calendarFile([entry], 1796100000).replace(/\r\n /g, "");
    expect(ics).toContain("SUMMARY:Kickback: confirm who came at Dinner\\, on chain\\; again");
    expect(ics).toContain("Line one\\nLine two\\n\\nhttps://kickback.kleros.io/organise/0xabc");
  });

  it("escapes a bare carriage return, so no text can start a property of its own", () => {
    const sneaky = {
      ...entry,
      title: "Dinner\rATTENDEE:mailto:x@example.com",
      description: "One\r\nTwo\rThree",
      url: "https://kickback.kleros.io/organise/0xabc\rORGANIZER:x",
      uid: "a\r\nb@kickback",
    };
    const lines = calendarFile([sneaky], 1796100000).replace(/\r\n /g, "").split("\r\n");
    // a CR or LF left anywhere but between lines would let a calendar read a new property
    expect(lines.every((l) => !/[\r\n]/.test(l))).toBe(true);
    expect(lines).toContain("SUMMARY:Dinner\\nATTENDEE:mailto:x@example.com");
    expect(lines.some((l) => l.startsWith("ATTENDEE") || l.startsWith("ORGANIZER"))).toBe(false);
    expect(lines).toContain("UID:ab@kickback");
    expect(lines).toContain("URL:https://kickback.kleros.io/organise/0xabcORGANIZER:x");
    expect(lines.find((l) => l.startsWith("DESCRIPTION:One"))).toContain("One\\nTwo\\nThree\\n\\n");
  });

  it("opens Google Calendar and Outlook with the entry filled in", () => {
    const g = new URL(googleCalendarUrl(entry));
    expect(g.origin).toBe("https://calendar.google.com");
    expect(g.searchParams.get("action")).toBe("TEMPLATE");
    expect(g.searchParams.get("dates")).toBe("20261201T133000Z/20261201T143000Z");
    expect(g.searchParams.get("text")).toBe(entry.title);
    expect(g.searchParams.get("details")).toContain(entry.url);
    const o = new URL(outlookCalendarUrl(entry));
    expect(o.hostname).toBe("outlook.live.com");
    expect(o.searchParams.get("startdt")).toBe("2026-12-01T13:30:00Z");
    expect(o.searchParams.get("subject")).toBe(entry.title);
  });
});
