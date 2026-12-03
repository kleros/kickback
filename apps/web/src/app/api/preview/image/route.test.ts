// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

import { previewTransport } from "@/features/event/info/preview";

import { GET, runtime } from "./route";

const png = () =>
  new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), { headers: { "content-type": "image/png" } });
const get = (url: string) => GET(new Request(`https://app.test/api/preview/image?url=${encodeURIComponent(url)}`));

afterEach(() => vi.restoreAllMocks());
it("serves images with restrictive headers on successes and failures", async () => {
  vi.spyOn(previewTransport, "resolve").mockResolvedValue([{ address: "1.1.1.1", family: 4 }]);
  vi.spyOn(previewTransport, "fetch").mockImplementation(async () => png());
  expect(runtime).toBe("nodejs");
  for (const url of ["https://images.lumacdn.com/a.png", "http://127.0.0.1"]) {
    const res = await get(url);
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBeTruthy();
    expect(res.status).toBe(url.startsWith("https") ? 200 : 400);
  }
});
it("proxies Luma's pictures from images.lumacdn.com with long caching, and no other host", async () => {
  const dns = vi.spyOn(previewTransport, "resolve").mockResolvedValue([{ address: "1.1.1.1", family: 4 }]);
  vi.spyOn(previewTransport, "fetch").mockImplementation(async () => png());
  const cover = await get("https://images.lumacdn.com/uploads/ma/cover.png");
  expect(cover.status).toBe(200);
  expect(cover.headers.get("Cache-Control")).toBe("public, max-age=86400, s-maxage=604800, immutable");
  expect(cover.headers.get("Content-Type")).toBe("image/png");
  dns.mockClear();
  for (const url of [
    "https://luma.com/a.png",
    "https://lu.ma/a.png",
    "https://partiful.com/a.png",
    "https://www.eventbrite.com/a.png",
    "https://lumacdn.com/a.png",
    "https://images.lumacdn.com.evil.com/a.png",
    "https://evil.com/a.png",
  ]) {
    const res = await get(url);
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  }
  // a refused host is never looked up
  expect(dns).not.toHaveBeenCalled();
});
