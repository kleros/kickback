import { expect, it, vi } from "vitest";

import { eventCardMetadata, readEventCard } from "../openGraph";

vi.mock("@kickback/core", async (original) => ({
  ...(await original<typeof import("@kickback/core")>()),
  readEvent: vi.fn(async () => ({
    contract: "0x1111111111111111111111111111111111111111",
    name: "Kleros Party ‮tnevE laiciffO",
    eventStart: 1_800_000_000,
    depositAmount: 10n ** 16n,
    decimals: 18,
    symbol: "ETH",
  })),
}));

it("the link card and page title never carry a direction override from the stored name", async () => {
  const card = await readEventCard({} as never, "0x1111111111111111111111111111111111111111", {
    factory: "0x2222222222222222222222222222222222222222",
  } as never);
  expect(card.title).toBe("Kleros Party tnevE laiciffO");
  const meta = eventCardMetadata(card, "0x1111111111111111111111111111111111111111");
  expect(meta.title).not.toMatch(/‮/);
  expect(meta.openGraph.description).not.toMatch(/‮/);
});

it("the link card's date is the event's own day when Luma names its time zone, else the full time in UTC", async () => {
  // 1_800_000_000 = Fri 15 Jan 2027, 08:00 UTC: still Thu 14 Jan in Honolulu
  const { cardDate } = await import("../openGraph");
  expect(cardDate(1_800_000_000, "Pacific/Honolulu")).toBe("Thu 14 Jan 2027");
  expect(cardDate(1_800_000_000, "Asia/Kolkata")).toBe("Fri 15 Jan 2027");
  expect(cardDate(1_800_000_000, null)).toBe("Fri 15 Jan 2027, 08:00 UTC");
  expect(cardDate(1_800_000_000, "Not/AZone")).toBe("Fri 15 Jan 2027, 08:00 UTC");
});
