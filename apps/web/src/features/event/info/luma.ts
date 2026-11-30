import { LUMA_URL } from "@kickback/core";

import { parseLuma, type LumaResult } from "@/lib/luma";

import { fetchPreviewResource, previewTransport, type PreviewTransport } from "./preview";

export { parseLuma };

/**
 * The slug of a Luma event page ("abc123" for https://luma.com/abc123, "event/evt-…" for an /event/evt-… page).
 * Only a link the guest page accepts (core LUMA_URL), and only a plain slug: anything else throws.
 */
export function lumaSlug(raw: string): string {
  if (typeof raw !== "string" || raw.length > 200 || !LUMA_URL.test(raw)) throw new Error("Not a Luma event link.");
  const path = new URL(raw).pathname.replace(/^\/|\/$/g, "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(path) && !/^event\/evt-[A-Za-z0-9]{1,40}$/.test(path))
    throw new Error("Not a Luma event link.");
  return path;
}

/** Luma's public JSON for a slug: always on api.lu.ma, whatever the slug holds. */
export function lumaApiUrl(slug: string): URL {
  const url = new URL("https://api.lu.ma/url");
  url.searchParams.set("url", slug);
  return url;
}

/** Only https://api.lu.ma/url: the request (and any redirect, which is refused anyway) never goes elsewhere. */
export function lumaApiCheck(raw: string): URL {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.hostname !== "api.lu.ma" ||
    url.port ||
    url.username ||
    url.password ||
    url.pathname !== "/url"
  )
    throw new Error("Luma host is not allowed.");
  return url;
}

export const LUMA_MAX_BYTES = 256 * 1024;
export const LUMA_TIMEOUT_MS = 2500;

/** The event's details from Luma, through the same checked fetch as link previews (no redirects, 2.5 s, 256 KB). */
export async function fetchLuma(raw: string, transport: PreviewTransport = previewTransport): Promise<LumaResult> {
  const { bytes } = await fetchPreviewResource(
    lumaApiUrl(lumaSlug(raw)).href,
    LUMA_MAX_BYTES,
    ["application/json"],
    transport,
    { validate: lumaApiCheck, accept: "application/json", timeoutMs: LUMA_TIMEOUT_MS, maxRedirects: 0 },
  );
  return parseLuma(JSON.parse(new TextDecoder().decode(bytes)));
}

const MEMO_MS = 5 * 60_000;
const MEMO_MAX = 200;
const memo = new Map<string, { at: number; result: LumaResult }>();

/** fetchLuma, remembered for 5 minutes per server instance (at most 200 events). */
export async function lumaDetails(raw: string, transport: PreviewTransport = previewTransport, now = Date.now()) {
  const slug = lumaSlug(raw);
  const hit = memo.get(slug);
  if (hit && now - hit.at < MEMO_MS) return hit.result;
  const result = await fetchLuma(raw, transport);
  memo.delete(slug);
  memo.set(slug, { at: now, result });
  while (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
  return result;
}

/** For tests. */
export function clearLumaMemo() {
  memo.clear();
}
