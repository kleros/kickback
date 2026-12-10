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

const LUMA_MAX_BYTES = 256 * 1024;
const LUMA_TIMEOUT_MS = 2500;

/** The event's details from Luma, through the same checked fetch as the image proxy (no redirects, 2.5 s, 256 KB). */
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
/** A failed answer (dead link, rate limit, timeout) is remembered too, briefly, so pages do not ask again per render. */
const FAIL_MS = 60_000;
const MEMO_MAX = 200;
const memo = new Map<string, { at: number; result?: LumaResult; error?: unknown }>();
const inFlight = new Map<string, Promise<LumaResult>>();

/**
 * fetchLuma, remembered per server instance (at most 200 events): an answer for 5 minutes, a failure for 1 minute.
 * Requests for the same event while one is in flight share it.
 */
export async function lumaDetails(raw: string, transport: PreviewTransport = previewTransport, now = Date.now()) {
  const slug = lumaSlug(raw);
  const hit = memo.get(slug);
  if (hit && now - hit.at < (hit.result ? MEMO_MS : FAIL_MS)) {
    if (hit.result) return hit.result;
    throw hit.error;
  }
  const running = inFlight.get(slug);
  if (running) return running;
  const keep = (entry: { result?: LumaResult; error?: unknown }) => {
    memo.delete(slug);
    memo.set(slug, { at: now, ...entry });
    while (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
  };
  const request = fetchLuma(raw, transport).then(
    (result) => {
      keep({ result });
      return result;
    },
    (error: unknown) => {
      keep({ error });
      throw error;
    },
  );
  inFlight.set(slug, request);
  try {
    return await request;
  } finally {
    inFlight.delete(slug);
  }
}

/** For tests. */
export function clearLumaMemo() {
  inFlight.clear();
  memo.clear();
}
