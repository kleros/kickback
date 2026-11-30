import { expect, it } from "vitest";

import type { KickbackEvent } from "../../api/useEvent";
import { detailsModel, eventDetails } from "../useEventDetails";

const event = {
  contract: "0x1111111111111111111111111111111111111111",
  eventName: "Dinner",
  eventStart: 1000,
  clock: null,
} as unknown as KickbackEvent;

it("links only a Luma page, never another site stored on chain", () => {
  const phishing = { ...event, url: "https://kleros-claim.example/airdrop", lumaUrl: undefined } as KickbackEvent;
  expect(eventDetails(phishing).link).toBeNull();
  const luma = { ...event, url: "https://luma.com/abc123", lumaUrl: "https://luma.com/abc123" } as KickbackEvent;
  expect(eventDetails(luma).link).toBe("https://luma.com/abc123");
});

it("shows one picture of the event: Luma's social card only when there is no cover", () => {
  const luma = {
    name: "Dinner",
    startAt: null,
    endAt: null,
    timezone: null,
    cover: "/api/preview/image?url=cover",
    social: "/api/preview/image?url=social",
    description: [],
    hosts: [],
    moreHosts: 0,
    venue: null,
  };
  expect(detailsModel(event, luma).preview?.image).toBeNull();
  expect(detailsModel(event, { ...luma, cover: null }).preview?.image).toBe("/api/preview/image?url=social");
});
