import type { Page, Route } from "@playwright/test";

import { lumaPrivate, lumaPublicFull } from "@/features/event/info/__tests__/lumaFixtures";
import { parseLuma } from "@/features/event/info/luma";

import type { LumaResult } from "@/lib/luma";

/** A 1×1 PNG, standing in for every Luma picture (the container cannot reach Luma). */
export const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

export const LUMA_PUBLIC = parseLuma(lumaPublicFull);
export const LUMA_PRIVATE = parseLuma(lumaPrivate);

/** A public answer whose description links to `contract`'s deposit page: only then does a guest page show it. */
export function linkedTo(body: LumaResult, contract: string): LumaResult {
  return body.visibility === "public"
    ? { ...body, details: { ...body.details, linked: [contract.toLowerCase()] } }
    : body;
}

type Answer = { status?: number; body: unknown; delayMs?: number };

/**
 * Answers the site's /api/luma in the browser (public, private, an error, or slow), and every proxied picture with
 * a tiny PNG; the Google map is a blank page. Returns the URLs asked for.
 */
export async function routeLuma(page: Page, answer: Answer) {
  const asked: string[] = [];
  await page.route("**/api/luma?*", async (route: Route) => {
    asked.push(route.request().url());
    if (answer.delayMs) await new Promise((r) => setTimeout(r, answer.delayMs));
    await route
      .fulfill({
        status: answer.status ?? 200,
        contentType: "application/json",
        body: JSON.stringify(answer.body),
      })
      .catch(() => {
        /* the page has moved on */
      });
  });
  await page.route("**/api/preview/image?*", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: TINY_PNG }),
  );
  await page.route("https://www.google.com/maps**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>map</title>" }),
  );
  return asked;
}
