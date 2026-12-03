import type { Page } from "@playwright/test";

import { lumaPublicFull } from "@/features/event/info/__tests__/lumaFixtures";
import { parseLuma } from "@/features/event/info/luma";

import { expect, test } from "../fixtures";
import { linkedTo, LUMA_PRIVATE, LUMA_PUBLIC, routeLuma } from "../fixtures/luma";
import { suiteEvent } from "../utils/suiteEvent";

/** Hardhat's account #3: funded and unlocked on the node, and never used by another spec. */
const GUEST = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";

const PRIVATE_NOTE = "This Luma event is private";

/** The public fixture with 12 hosts and a long description (only its opening is shown). */
function bigLuma() {
  const raw = structuredClone(lumaPublicFull) as unknown as {
    data: { hosts: unknown[]; description_mirror: { content: unknown[] } };
  };
  raw.data.hosts = Array.from({ length: 12 }, (_, i) => ({ api_id: `u${i}`, name: `Host number ${i + 1}` }));
  raw.data.description_mirror.content.push({
    type: "paragraph",
    content: [{ type: "text", text: "word ".repeat(80) + "END" }],
  });
  return linkedTo(parseLuma(raw), suiteEvent().contract);
}

async function noSideScroll(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

test.describe("event details from Luma on the guest page", () => {
  test("a public Luma event shows its cover, description, hosts and venue below the deposit card", async ({ page }) => {
    const asked = await routeLuma(page, { body: linkedTo(LUMA_PUBLIC, suiteEvent().contract) });
    await page.goto(`/event/${suiteEvent().contract}`);
    const ticket = page.getByTestId("ticket");
    await expect(ticket).toHaveAttribute("data-state", "rest");
    const details = page.getByTestId("event-details");
    await details.scrollIntoViewIfNeeded();
    await expect(details.getByText("Join us for an evening of demos.", { exact: false })).toBeVisible();
    expect(asked[0]).toContain(`url=${encodeURIComponent("https://luma.com/proof-of-presence-local")}`);
    await expect(details.locator(".ed-cover")).toHaveAttribute(
      "src",
      /^(https?:\/\/[^/]+)?\/api\/preview\/image\?url=/,
    );
    // one picture of the event: with a cover, the Luma card is a text card
    await expect(details.locator(".ed-preview img")).toHaveCount(0);
    await expect(details.getByLabel("Hosts")).toContainText("Kleros | Events");
    const venue = page.getByTestId("event-venue");
    await expect(venue).toContainText("2665 Mission St, San Francisco, CA 94110, USA");
    // the map loads only on a tap: nothing goes to Google before
    await expect(venue.locator("iframe")).toHaveCount(0);
    await venue.getByRole("button", { name: "Show map" }).click();
    await expect(venue.locator("iframe")).toHaveAttribute("src", /^https:\/\/www\.google\.com\/maps\?q=/);
    await expect(venue.getByRole("link", { name: /Open in Maps/ })).toHaveAttribute(
      "href",
      /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/,
    );
    // the details come after the card, never above it: below it in one column, beside it (on the right) when wide
    const card = await ticket.boundingBox();
    const section = await details.boundingBox();
    expect(section!.y > card!.y + card!.height || section!.x >= card!.x + card!.width).toBe(true);
    expect(await noSideScroll(page)).toBe(true);
    // the page never says "book"
    expect(await page.locator("main").innerText()).not.toMatch(/\bbook(ed|ing)?\b/i);
  });

  test("a cover that cannot load leaves no empty box: the poster keeps its name and date", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await routeLuma(page, { body: linkedTo(LUMA_PUBLIC, suiteEvent().contract) });
    // the image proxy refuses a cover over its size limit
    await page.route("**/api/preview/image?*", (route) =>
      route.fulfill({ status: 400, contentType: "application/json", body: '{"error":"Image too large."}' }),
    );
    await page.goto(`/event/${suiteEvent().contract}`);
    await expect(page.getByTestId("ticket")).toHaveAttribute("data-state", "rest");
    const details = page.getByTestId("event-details");
    await details.scrollIntoViewIfNeeded();
    await expect(details.getByText("Join us for an evening of demos.", { exact: false })).toBeVisible();
    await details.locator(".ed-poster").scrollIntoViewIfNeeded();
    await expect(details.locator(".ed-cover")).toHaveCount(0);
    await expect(details.locator(".ed-poster h2")).toBeVisible();
    await expect(details.getByLabel("Hosts").locator("img")).toHaveCount(0);
    expect(await noSideScroll(page)).toBe(true);
  });

  test("a private Luma event shows only the Luma card, and none of its details", async ({ page }) => {
    const asked = await routeLuma(page, { body: LUMA_PRIVATE });
    await page.goto(`/event/${suiteEvent().contract}`);
    await expect(page.getByTestId("ticket")).toHaveAttribute("data-state", "rest");
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    const details = page.getByTestId("event-details");
    await expect(details).toContainText("Luma event page");
    await expect(page.getByTestId("event-venue")).toHaveCount(0);
    await expect(details.getByLabel("Hosts")).toHaveCount(0);
    await expect(details.locator(".ed-cover")).toHaveCount(0);
    await expect(page.getByText(PRIVATE_NOTE)).toHaveCount(0);
  });

  test("a public Luma page that does not link back shows none of its details, and the organiser", async ({ page }) => {
    await routeLuma(page, { body: LUMA_PUBLIC });
    await page.goto(`/event/${suiteEvent().contract}`);
    await expect(page.getByTestId("ticket")).toHaveAttribute("data-state", "rest");
    const note = page.getByTestId("luma-not-linked");
    await expect(note).toContainText("This Luma page does not link back here.");
    await expect(note).toContainText("Organiser 0x");
    const details = page.getByTestId("event-details");
    await expect(details).toContainText("Luma event page");
    await expect(page.getByTestId("event-venue")).toHaveCount(0);
    await expect(details.getByLabel("Hosts")).toHaveCount(0);
    await expect(details.locator(".ed-cover")).toHaveCount(0);
    expect(await noSideScroll(page)).toBe(true);
  });

  for (const [name, answer] of [
    ["Luma's answer fails", { status: 502, body: { error: "Luma details unavailable." } }],
    ["Luma takes 10 seconds", { body: LUMA_PUBLIC, delayMs: 10_000 }],
  ] as const)
    test(`the deposit card stays ready when ${name}`, async ({ page, wallet }) => {
      await routeLuma(page, answer);
      await page.goto(`/event/${suiteEvent().contract}`);
      await wallet.connect(GUEST);
      const ticket = page.getByTestId("ticket");
      await expect(ticket).toHaveAttribute("data-state", "ready", { timeout: 8_000 });
      await expect(ticket.getByRole("button", { name: /^Deposit/ })).toBeEnabled();
      await expect(page.getByTestId("event-details")).toContainText("Luma event page");
      await expect(page.getByTestId("event-venue")).toHaveCount(0);
    });

  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ] as const)
    test(`on a ${width}px phone the deposit card starts in the first screen, with no sideways scroll`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await routeLuma(page, { body: linkedTo(LUMA_PUBLIC, suiteEvent().contract) });
      await page.goto(`/event/${suiteEvent().contract}`);
      const ticket = page.getByTestId("ticket");
      await expect(ticket).toHaveAttribute("data-state", "rest");
      const header = await page.locator("header").first().boundingBox();
      // after the card's entrance: the rise moves it while it plays
      await ticket.evaluate((c) => Promise.all(c.getAnimations().map((a) => a.finished)));
      const box = await ticket.boundingBox();
      expect(box!.y).toBeLessThan(height / 2);
      expect(box!.y - (header!.y + header!.height)).toBeLessThan(200);
      const button = await ticket.locator(".tk-btn").boundingBox();
      expect(button!.y + button!.height).toBeLessThanOrEqual(height * 1.5);
      await page.getByTestId("event-venue").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("event-venue")).toBeVisible();
      // the card did not move when the details arrived
      await page.evaluate(() => window.scrollTo(0, 0));
      expect((await ticket.boundingBox())!.y).toBeCloseTo(box!.y, 0);
      expect(await noSideScroll(page)).toBe(true);
    });
});

test.describe("Luma details shown as Luma shows them", () => {
  test("the venue's name, a Maps search for the named place, and +4 more hosts", async ({ page }) => {
    await routeLuma(page, { body: bigLuma() });
    await page.goto(`/event/${suiteEvent().contract}`);
    const venue = page.getByTestId("event-venue");
    await venue.scrollIntoViewIfNeeded();
    await expect(venue.locator(".ed-venue-name")).toHaveText("Gray Area");
    await expect(venue).toContainText("2665 Mission St, San Francisco, CA 94110, USA");
    await expect(venue.getByRole("link", { name: /Open in Maps/ })).toHaveAttribute(
      "href",
      /query=Gray%20Area%2C%202665%20Mission%20St/,
    );
    const hosts = page.getByTestId("event-details").getByLabel("Hosts", { exact: true });
    await expect(hosts).toContainText("Host number 8");
    await expect(hosts).not.toContainText("Host number 9");
    await expect(hosts.getByRole("link", { name: "4 more hosts on Luma (opens in a new tab)" })).toHaveText("+4 more");
  });

  test("an answer that takes 8 seconds is still shown", async ({ page }) => {
    await routeLuma(page, { body: linkedTo(LUMA_PUBLIC, suiteEvent().contract), delayMs: 8_000 });
    await page.goto(`/event/${suiteEvent().contract}`);
    await expect(page.getByTestId("event-venue")).toContainText("Gray Area", { timeout: 15_000 });
  });
});

test.describe("phone tap areas in the Luma details", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test("Open in Maps is at least 44px tall to a finger", async ({ page }) => {
    await routeLuma(page, { body: bigLuma() });
    await page.goto(`/event/${suiteEvent().contract}`);
    const tapHeight = (sel: string) =>
      page.locator(sel).evaluate((el) => {
        const after = getComputedStyle(el, "::after");
        const extra = after.content === "none" ? 0 : -parseFloat(after.top) - parseFloat(after.bottom);
        return el.getBoundingClientRect().height + extra;
      });
    await page.getByTestId("event-venue").scrollIntoViewIfNeeded();
    expect(await tapHeight(".ed-maps")).toBeGreaterThanOrEqual(44);
  });
});

test.describe("guest page preview on the create page", () => {
  test("a public Luma event shows its details, and pasting its link fills the name, dates and time zone", async ({
    page,
  }) => {
    await routeLuma(page, { body: LUMA_PUBLIC });
    await page.goto("/organise/new");
    const preview = page.getByRole("complementary", { name: "Guest page preview" });
    await expect(preview).toContainText("Paste the event's Luma link");
    await page.getByLabel("Luma event page").fill("luma.com/cc7vxzrr");
    await expect(preview.getByTestId("event-venue")).toContainText("2665 Mission St");
    await expect(preview).toContainText("Join us for an evening of demos.");
    await expect(preview.getByLabel("Hosts")).toContainText("Kleros | Events");
    // nothing to press: the form takes what Luma has as soon as the link is pasted
    await expect(page.getByLabel("Event name")).toHaveValue("Kleros Builders Night");
    await expect(page.getByLabel("Time zone of the event")).toHaveValue("America/Los_Angeles");
    await expect(page.getByRole("textbox", { name: /^Starts/ })).toHaveValue("2026-12-03T10:00");
    await expect(page.getByRole("textbox", { name: /^Ends/ })).toHaveValue("2026-12-03T14:00");
    await expect(page.getByTestId("luma-fill")).toContainText(
      "The name, dates and time zone were filled from Luma. You can change them.",
    );
    // the preview takes the form's name
    await expect(preview.getByRole("heading", { level: 2, name: "Kleros Builders Night" })).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
  });

  test("an unnamed event shows one placeholder name, and Try again reads Luma again after a failure", async ({
    page,
  }) => {
    let fail = true;
    await routeLuma(page, { body: LUMA_PUBLIC });
    await page.route("**/api/luma?*", async (route) => {
      if (!fail) return route.fallback();
      await route.fulfill({ status: 502, contentType: "application/json", body: '{"error":"x"}' });
    });
    await page.goto("/organise/new");
    const preview = page.getByRole("complementary", { name: "Guest page preview" });
    await page.getByLabel("Luma event page").fill("luma.com/cc7vxzrr");
    await expect(preview.getByTestId("guest-preview-status")).toContainText("Luma did not answer", { timeout: 15_000 });
    fail = false;
    await preview.getByRole("button", { name: "Try again" }).click();
    await expect(preview.getByTestId("event-venue")).toContainText("Gray Area");
    // the name came from Luma; cleared, it stays clear (filled once per link), and the preview shows a placeholder
    await expect(page.getByLabel("Event name")).toHaveValue("Kleros Builders Night");
    await page.getByLabel("Event name").fill("");
    await page.waitForTimeout(600);
    await expect(page.getByLabel("Event name")).toHaveValue("");
    // the poster uses the same placeholder as the head, never Luma's own title
    await expect(preview.locator(".og-guest-head strong")).toHaveText("Your event's name");
    await expect(preview.getByRole("heading", { level: 2, name: "Your event's name" })).toBeVisible();
  });

  test("a private Luma event says so, and still fills the name, dates and time zone", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await routeLuma(page, { body: LUMA_PRIVATE });
    await page.goto("/organise/new");
    await page.getByLabel("Luma event page").fill("https://luma.com/eprlj5e3");
    const preview = page.getByRole("complementary", { name: "Guest page preview" });
    await expect(preview).toContainText(
      "This Luma event is private, so guests see only the deposit card and a link to Luma. Make it public on Luma to show its details here.",
    );
    await expect(page.getByLabel("Event name")).toHaveValue("Private dinner");
    await expect(page.getByLabel("Time zone of the event")).toHaveValue("America/Los_Angeles");
    await expect(page.getByRole("textbox", { name: /^Starts/ })).toHaveValue("2026-12-03T10:00");
    // on a phone the preview comes after the form
    const form = await page.getByTestId("create-form").boundingBox();
    const aside = await preview.boundingBox();
    expect(aside!.y).toBeGreaterThan(form!.y + form!.height);
    expect(await noSideScroll(page)).toBe(true);
  });
});
