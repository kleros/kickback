import { describe, expect, it } from "vitest";

import { calendarFile } from "../calendar";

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
});
