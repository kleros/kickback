import { attendanceFromCsv } from "@kickback/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  addNames,
  forgetCheckin,
  forgetLuma,
  forgetNames,
  LUMA_KEEP_DAYS,
  lumaUnsaved,
  readCheckin,
  readExport,
  readNames,
  readTicks,
  slimLumaCsv,
  writeCheckin,
  writeExport,
  writeTicks,
} from "../lumaBook";
import { hasWalletColumn, matchLuma } from "../lumaMatch";

const EV = "0x00000000000000000000000000000000000000Ee";
const ALICE = "0x00000000000000000000000000000000000000A1";
const DAVE = "0x00000000000000000000000000000000000000D4";
const GUEST = "0x00000000000000000000000000000000000000c3";

describe("lumaBook: data belongs to the organiser wallet that loaded it", () => {
  beforeEach(() => window.localStorage.clear());

  it("keeps names, exports and ticks per organiser wallet", () => {
    addNames(EV, ALICE, [{ wallet: GUEST, name: "Erin", email: "erin@example.com", luma: "pending" }]);
    writeExport(EV, ALICE, { name: "luma.csv", text: "x", at: 1 });
    writeTicks(EV, ALICE, [GUEST.toLowerCase()]);
    expect(readNames(EV, ALICE)[GUEST.toLowerCase()]?.name).toBe("Erin");
    // a new organiser of the same event on this device starts with nothing
    expect(readNames(EV, DAVE)).toEqual({});
    expect(readExport(EV, DAVE)).toBeNull();
    expect(readTicks(EV, DAVE)).toBeNull();
  });

  it("reads a name saved with invisible characters back clean", () => {
    window.localStorage.clear();
    addNames(EV, ALICE, [{ wallet: GUEST, name: "\u202eZo\u200be Zed", email: "z@x.io\u200b", luma: "approved" }]);
    expect(readNames(EV, ALICE)[GUEST.toLowerCase()]).toMatchObject({ name: "Zoe Zed", email: "z@x.io" });
  });

  it("moves data saved under the older per-event key to the organiser who reads it first", () => {
    window.localStorage.setItem(`kb:luma:ticks:${EV.toLowerCase()}`, JSON.stringify([GUEST.toLowerCase()]));
    expect(readTicks(EV, ALICE)).toEqual([GUEST.toLowerCase()]);
    expect(window.localStorage.getItem(`kb:luma:ticks:${EV.toLowerCase()}`)).toBeNull();
    expect(readTicks(EV, DAVE)).toBeNull();
  });
});

describe("lumaBook: names never outlive what they came from", () => {
  beforeEach(() => window.localStorage.clear());
  const erin = [{ wallet: GUEST, name: "Erin", email: "erin@example.com", luma: "approved" as const }];

  it("forgetting the check-in list also forgets its names when no Guests-tab export is loaded", () => {
    writeCheckin(EV, ALICE, { name: "checkin.csv", text: "x", at: 1 });
    addNames(EV, ALICE, erin);
    forgetCheckin(EV, ALICE);
    expect(readNames(EV, ALICE)).toEqual({});
  });

  it("keeps the names while a Guests-tab export is loaded", () => {
    writeExport(EV, ALICE, { name: "luma.csv", text: "x", at: 1 });
    writeCheckin(EV, ALICE, { name: "checkin.csv", text: "x", at: 1 });
    addNames(EV, ALICE, erin);
    forgetCheckin(EV, ALICE);
    expect(readNames(EV, ALICE)[GUEST.toLowerCase()]?.name).toBe("Erin");
  });

  it("forgetNames forgets the names only", () => {
    writeExport(EV, ALICE, { name: "luma.csv", text: "x", at: 1 });
    addNames(EV, ALICE, erin);
    forgetNames(EV, ALICE);
    expect(readNames(EV, ALICE)).toEqual({});
    expect(readExport(EV, ALICE)).not.toBeNull();
  });
});

describe("lumaBook: guest data expires", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const erin = [{ wallet: GUEST, name: "Erin", email: "erin@example.com", luma: "approved" as const }];
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it(`drops names, exports, check-ins and ticks read more than ${LUMA_KEEP_DAYS} days after they were saved`, () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 1) });
    addNames(EV, ALICE, erin);
    writeExport(EV, ALICE, { name: "luma.csv", text: "name\nErin\n", at: Date.now() });
    writeCheckin(EV, ALICE, { name: "checkin.csv", text: "name\nErin\n", at: Date.now() });
    writeTicks(EV, ALICE, [GUEST.toLowerCase()]);
    vi.setSystemTime(Date.now() + (LUMA_KEEP_DAYS - 1) * DAY);
    expect(readNames(EV, ALICE)[GUEST.toLowerCase()]?.name).toBe("Erin");
    expect(readExport(EV, ALICE)).not.toBeNull();
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(readNames(EV, ALICE)).toEqual({});
    expect(readExport(EV, ALICE)).toBeNull();
    expect(readCheckin(EV, ALICE)).toBeNull();
    expect(readTicks(EV, ALICE)).toBeNull();
    // and nothing is left in the browser
    expect(window.localStorage.length).toBe(0);
  });

  it("dates data saved before it had a date from its own load time, or from the first read", () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 1) });
    const k = (kind: string) => `kb:luma:${kind}:${EV.toLowerCase()}:${ALICE.toLowerCase()}`;
    window.localStorage.setItem(
      k("export"),
      JSON.stringify({ name: "old.csv", text: "x", at: Date.now() - (LUMA_KEEP_DAYS + 10) * DAY }),
    );
    window.localStorage.setItem(k("names"), JSON.stringify({ [GUEST.toLowerCase()]: { name: "Erin", email: "" } }));
    expect(readExport(EV, ALICE)).toBeNull();
    expect(readNames(EV, ALICE)[GUEST.toLowerCase()]?.name).toBe("Erin");
    vi.setSystemTime(Date.now() + (LUMA_KEEP_DAYS + 1) * DAY);
    expect(readNames(EV, ALICE)).toEqual({});
  });
});

describe("lumaBook: only what the site reads is kept", () => {
  beforeEach(() => window.localStorage.clear());
  const A = "0x02459459716683608130dca53f9E0Bf471C0B59C";
  const B = "0x259a1084C2043a7B3b5b288596E05C41b8EFa5d6";
  const full = [
    "api_id,name,first_name,email,phone_number,approval_status,checked_in_at,qr_code_url,ticket_name,eth_address,What brings you?",
    `g1,"Erin, E",Erin,erin@x.io,+44 7700 900123,approved,2026-11-04T19:00:00Z,https://luma.com/check-in/abc,Deposit,${A},"I like ""cake"""`,
    `g2,Bo,Bo,bo@x.io,+44 7700 900456,pending_approval,,https://luma.com/check-in/def,Deposit,${B},`,
    "g3,,,,,,,,,,",
    "g4,Cy",
  ].join("\r\n");

  it("keeps names, emails, statuses, check-ins and wallets; drops phone numbers, answers and check-in links", () => {
    writeExport(EV, ALICE, { name: "luma.csv", text: full, at: 1 });
    const saved = readExport(EV, ALICE)!;
    expect(saved.name).toBe("luma.csv");
    expect(saved.text).not.toContain("7700");
    expect(saved.text).not.toContain("check-in/abc");
    expect(saved.text).not.toContain("cake");
    expect(saved.text).not.toContain("g1");
    expect(window.localStorage.getItem(`kb:luma:export:${EV.toLowerCase()}:${ALICE.toLowerCase()}`)).not.toContain(
      "7700",
    );
    // read back, it gives the same rows as the whole export
    expect(matchLuma(saved.text, [A])).toEqual(matchLuma(full, [A]));
    expect(attendanceFromCsv(saved.text, [A, B])).toEqual(attendanceFromCsv(full, [A, B]));
    expect(hasWalletColumn(saved.text)).toBe(true);
  });

  it("keeps any column holding an address when there is no wallet column (the check-in list reads those)", () => {
    const loose = ["name,phone,Your address", `Al,+1 555,${A}`, "Bo,+1 556,none"].join("\n");
    writeCheckin(EV, ALICE, { name: "checkin.csv", text: loose, at: 1 });
    const saved = readCheckin(EV, ALICE)!;
    expect(saved.text).not.toContain("555");
    expect(attendanceFromCsv(saved.text, [A])).toEqual(attendanceFromCsv(loose, [A]));
    expect(slimLumaCsv(loose)).toBe(`"name","Your address"\n"Al","${A}"\n"Bo","none"\n`);
  });
});

describe("lumaBook: a list this browser cannot keep", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("says so, leaves no older copy behind, and clears once a save works or the list is forgotten", () => {
    writeExport(EV, ALICE, { name: "old.csv", text: "name\nOld\n", at: 1 });
    const told = vi.fn();
    window.addEventListener("kb-luma-unsaved", told);
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(writeExport(EV, ALICE, { name: "new.csv", text: "name\nNew\n", at: 2 })).toBe(false);
    expect(lumaUnsaved(EV)).toBe(true);
    // only this event's list: another event's page says nothing
    expect(lumaUnsaved(GUEST)).toBe(false);
    expect(told).toHaveBeenCalledTimes(1);
    expect(readExport(EV, ALICE)).toBeNull();
    setItem.mockRestore();
    expect(writeExport(EV, ALICE, { name: "new.csv", text: "name\nNew\n", at: 2 })).toBe(true);
    expect(lumaUnsaved(EV)).toBe(false);
    expect(told).toHaveBeenCalledTimes(2);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    addNames(EV, ALICE, [{ wallet: GUEST, name: "Erin", email: "e@x.io" }]);
    expect(lumaUnsaved(EV)).toBe(true);
    forgetLuma(EV, ALICE);
    expect(lumaUnsaved(EV)).toBe(false);
    window.removeEventListener("kb-luma-unsaved", told);
  });
});
