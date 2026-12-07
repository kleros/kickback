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
