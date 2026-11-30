// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

import { previewTransport } from "@/features/event/info/preview";

import { GET as getImage } from "./image/route";
import { GET, runtime } from "./route";

afterEach(() => vi.restoreAllMocks());
it("returns text metadata as JSON and rejects forbidden URLs without DNS", async () => {
  const dns = vi.spyOn(previewTransport, "resolve").mockResolvedValue([{ address: "1.1.1.1", family: 4 }]);
  vi.spyOn(previewTransport, "fetch").mockImplementation(
    async () => new Response("<title>&lt;b&gt;Dinner&lt;/b&gt;</title>", { headers: { "content-type": "text/html" } }),
  );
  expect(runtime).toBe("nodejs");
  const response = await GET(new Request("https://app.test/api/preview?url=https://luma.com/event"));
  expect(await response.json()).toEqual({
    title: "<b>Dinner</b>",
    description: "",
    siteName: "",
    image: null,
    host: "luma.com",
  });
  dns.mockClear();
  expect((await GET(new Request("https://app.test/api/preview?url=http://luma.com"))).status).toBe(400);
  expect(dns).not.toHaveBeenCalled();
});
it("serves images with restrictive headers on successes and failures", async () => {
  vi.spyOn(previewTransport, "resolve").mockResolvedValue([{ address: "1.1.1.1", family: 4 }]);
  vi.spyOn(previewTransport, "fetch").mockImplementation(
    async () => new Response("GIF89a", { headers: { "content-type": "image/gif" } }),
  );
  for (const url of ["https://luma.com/a.gif", "http://127.0.0.1"]) {
    const res = await getImage(new Request(`https://app.test/api/preview/image?url=${encodeURIComponent(url)}`));
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBeTruthy();
    expect(res.status).toBe(url.startsWith("https") ? 200 : 400);
  }
});
it("proxies Luma's pictures from images.lumacdn.com with long caching, and no other host", async () => {
  vi.spyOn(previewTransport, "resolve").mockResolvedValue([{ address: "1.1.1.1", family: 4 }]);
  vi.spyOn(previewTransport, "fetch").mockImplementation(
    async () =>
      new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), { headers: { "content-type": "image/png" } }),
  );
  const get = (url: string) =>
    getImage(new Request(`https://app.test/api/preview/image?url=${encodeURIComponent(url)}`));
  const cover = await get("https://images.lumacdn.com/uploads/ma/cover.png");
  expect(cover.status).toBe(200);
  expect(cover.headers.get("Cache-Control")).toBe("public, max-age=86400, s-maxage=604800, immutable");
  expect(cover.headers.get("Content-Type")).toBe("image/png");
  expect((await get("https://luma.com/a.png")).headers.get("Cache-Control")).toBe("public, max-age=3600");
  for (const url of [
    "https://lumacdn.com/a.png",
    "https://images.lumacdn.com.evil.com/a.png",
    "https://evil.com/a.png",
  ])
    expect((await get(url)).status).toBe(400);
  // never a page from the image host
  expect((await GET(new Request("https://app.test/api/preview?url=https://images.lumacdn.com/a"))).status).toBe(400);
});
