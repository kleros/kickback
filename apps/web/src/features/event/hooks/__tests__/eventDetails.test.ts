import { expect, it } from "vitest";

import type { KickbackEvent } from "../../api/useEvent";
import { eventDetails } from "../useEventDetails";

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
