import { expect, it } from "vitest";

import type { LumaDetails } from "@/lib/luma";

import type { KickbackEvent } from "../../api/useEvent";
import { detailsModel, eventDetails } from "../useEventDetails";

const event = {
  contract: "0x1111111111111111111111111111111111111111",
  owner: "0x2222222222222222222222222222222222222222",
  eventName: "Dinner",
  eventStart: 1000,
  clock: null,
} as unknown as KickbackEvent;

const luma: LumaDetails = {
  name: "Dinner",
  startAt: null,
  endAt: null,
  timezone: null,
  cover: "/api/preview/image?url=cover",
  social: "/api/preview/image?url=social",
  description: [{ kind: "p", content: [{ text: "An evening of demos." }] }],
  hosts: [{ name: "Kleros | Events", avatar: null }],
  moreHosts: 0,
  venue: { title: null, place: "Gray Area", mapQuery: "Gray Area", online: false, guestsOnly: false },
  linked: ["0x1111111111111111111111111111111111111111"],
};

it("links only a Luma page, never another site stored on chain", () => {
  const phishing = { ...event, url: "https://kleros-claim.example/airdrop", lumaUrl: undefined } as KickbackEvent;
  expect(eventDetails(phishing).link).toBeNull();
  const page = { ...event, url: "https://luma.com/abc123", lumaUrl: "https://luma.com/abc123" } as KickbackEvent;
  expect(eventDetails(page).link).toBe("https://luma.com/abc123");
});

it("shows one picture of the event: Luma's social card only when there is no cover", () => {
  expect(detailsModel(event, luma).preview?.image).toBeNull();
  expect(detailsModel(event, { ...luma, cover: null }).preview?.image).toBe("/api/preview/image?url=social");
});

it("shows Luma's details only when its description links to this deposit page", () => {
  const linked = detailsModel(event, luma, "https://etherscan.io");
  expect(linked.notLinked).toBeUndefined();
  expect(linked.coverUrl).toBe("/api/preview/image?url=cover");
  expect(linked.details.hosts).toHaveLength(1);
  expect(linked.details).toHaveProperty("venue.place", "Gray Area");
  // another event's deposit page does not count
  const other = detailsModel(
    event,
    { ...luma, linked: ["0x3333333333333333333333333333333333333333"] },
    "https://etherscan.io/",
  );
  expect(other.coverUrl).toBeUndefined();
  expect(other.description).toBe("");
  expect(other.details.hosts).toEqual([]);
  expect(other.details).not.toHaveProperty("venue");
  expect(other.preview).toBeUndefined();
  expect(other.details.title).toBeNull();
  // the Luma card stays (guests register there), with the organiser's wallet to check
  expect(other.details.link).toBe(eventDetails(event).link);
  expect(other.notLinked).toEqual({ organiser: event.owner, href: `https://etherscan.io/address/${event.owner}` });
  expect(detailsModel(event, { ...luma, linked: [] }).notLinked).toEqual({ organiser: event.owner });
});

it("says nothing about linking while Luma has no public details (loading, an error, a private event)", () => {
  expect(detailsModel(event, null).notLinked).toBeUndefined();
});
