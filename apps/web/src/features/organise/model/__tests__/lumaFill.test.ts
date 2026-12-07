import { describe, expect, it } from "vitest";

import type { LumaDetails } from "@/lib/luma";

import { lumaFill, type FillForm } from "../lumaFill";
import { wallClockText, zonedUnix } from "../zone";

const luma: LumaDetails = {
  name: "Kleros Builders Night",
  startAt: Date.UTC(2026, 11, 3, 18) / 1000,
  endAt: Date.UTC(2026, 11, 3, 22) / 1000,
  timezone: "Asia/Kolkata",
  cover: null,
  social: null,
  description: [],
  hosts: [],
  moreHosts: 0,
  venue: null,
  linked: [],
};
const form: FillForm = { name: "", start: "2026-12-07T18:00", end: "2026-12-07T22:00", zone: "UTC", datesTyped: "" };
const zones = ["UTC", "Asia/Kolkata", "Europe/London"];

describe("Fill from Luma", () => {
  it("fills an empty name, and the dates and zone the organiser has not set", () => {
    expect(lumaFill(form, luma, zones)).toEqual({
      name: "Kleros Builders Night",
      nameFromLuma: "Kleros Builders Night",
      start: "2026-12-03T23:30",
      end: "2026-12-04T03:30",
      zone: "Asia/Kolkata",
      datesTyped: "luma",
    });
  });

  it("never changes what the organiser typed", () => {
    expect(lumaFill({ ...form, name: "Mine", datesTyped: "1" }, luma, zones)).toBeNull();
    expect(lumaFill({ ...form, datesTyped: "1" }, luma, zones)).toEqual({
      name: "Kleros Builders Night",
      nameFromLuma: "Kleros Builders Night",
    });
  });

  it("works from a private event's name and times alone", () => {
    const basics = { name: "Private night", startAt: luma.startAt, endAt: luma.endAt, timezone: "UTC" };
    expect(lumaFill(form, basics, zones)).toMatchObject({ name: "Private night", start: "2026-12-03T18:00" });
  });

  it("replaces what came from an earlier Luma link, and settles once the form holds Luma's values", () => {
    const first = { ...form, ...lumaFill(form, luma, zones) };
    expect(lumaFill(first, luma, zones)).toBeNull();
    const other = { ...luma, name: "Another night", startAt: luma.startAt! + 86400, endAt: luma.endAt! + 86400 };
    expect(lumaFill(first, other, zones)).toMatchObject({ name: "Another night", start: "2026-12-04T23:30" });
    // a name the organiser changed stays theirs
    expect(lumaFill({ ...first, name: "Edited" }, other, zones)).not.toHaveProperty("name");
  });

  it("keeps the form's zone when the browser does not know Luma's, and does not claim it came from Luma", () => {
    const fill = lumaFill(form, { ...luma, timezone: "Mars/Olympus" }, zones);
    expect(fill).toMatchObject({ start: "2026-12-03T18:00" });
    expect(fill).not.toHaveProperty("zone");
  });

  it("takes Luma's old zone name under its current one", () => {
    expect(lumaFill(form, { ...luma, timezone: "Asia/Calcutta" }, zones)).toMatchObject({ zone: "Asia/Kolkata" });
  });

  it("cuts a name to the contract's 200 bytes, between characters", () => {
    const name = lumaFill(form, { ...luma, name: "é".repeat(150) }, zones)?.name ?? "";
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(200);
    expect(name).toBe("é".repeat(100));
  });

  it("skips dates that make no sense", () => {
    expect(lumaFill(form, { ...luma, endAt: luma.startAt }, zones)).toEqual({
      name: "Kleros Builders Night",
      nameFromLuma: "Kleros Builders Night",
    });
  });
});

describe("wallClockText", () => {
  it("is the inverse of zonedUnix", () => {
    for (const zone of ["UTC", "Asia/Kolkata", "America/Los_Angeles", "Europe/London"]) {
      const unix = zonedUnix("2026-03-29T03:30", zone);
      expect(zonedUnix(wallClockText(unix, zone), zone)).toBe(unix);
    }
    expect(wallClockText(NaN, "UTC")).toBe("");
    expect(wallClockText(0, "Not/AZone")).toBe("");
  });
});
