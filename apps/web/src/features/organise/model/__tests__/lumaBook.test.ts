import { beforeEach, describe, expect, it } from "vitest";

import {
  addNames,
  forgetCheckin,
  forgetNames,
  markChecked,
  readChecked,
  readExport,
  readNames,
  readTicks,
  writeCheckin,
  writeExport,
  writeTicks,
} from "../lumaBook";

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

  it("keeps the door checks per event, whoever the organiser is, so no guest is approved twice", () => {
    markChecked(EV, GUEST, 5);
    expect(readChecked(EV)[GUEST.toLowerCase()]).toBe(5);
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
