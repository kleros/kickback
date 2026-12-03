// @vitest-environment node
import { describe, expect, it, vi, afterEach } from "vitest";

import {
  isPublicAddress,
  fetchPreviewResource,
  previewImage,
  previewImageUrl,
  previewTransport,
  type PreviewTransport,
} from "../preview";

const publicIP = { address: "93.184.216.34", family: 4 };
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const COVER = "https://images.lumacdn.com/uploads/ma/0b7c2d3e.png";
const transport = (body: BodyInit = new Uint8Array(PNG), mime = "image/png"): PreviewTransport => ({
  resolve: vi.fn(async () => [publicIP]),
  fetch: vi.fn(async () => new Response(body, { headers: { "content-type": mime } })),
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("image URLs", () => {
  it.each([COVER, "https://images.lumacdn.com/avatars/kl/a.png", "https://images.lumacdn.com/event-social/x.png"])(
    "allows %s",
    (raw) => {
      expect(previewImageUrl(raw).hostname).toBe("images.lumacdn.com");
    },
  );
  it.each([
    // pages and other hosts: the proxy serves Luma's pictures only
    "https://luma.com/a.png",
    "https://lu.ma/a.png",
    "https://partiful.com/a.png",
    "https://meetup.com/a.png",
    "https://www.eventbrite.com/a.png",
    "https://cdn.lu.ma/a.png",
    "https://social-images.lu.ma/a.png",
    "https://lumacdn.com/a.png",
    "https://x.images.lumacdn.com/a.png",
    "https://images.lumacdn.com.evil.com/a.png",
    "https://evil.com/a.png",
    "http://images.lumacdn.com/a.png",
    "ftp://images.lumacdn.com/a.png",
    "https://images.lumacdn.com:443/a.png",
    "https://images.lumacdn.com:8443/a.png",
    "https://a@images.lumacdn.com/a.png",
    "https://a:b@images.lumacdn.com/a.png",
    "https://@images.lumacdn.com/a.png",
    "https://images.lumacdn.com@evil.com",
    "https://images.lumacdn.com.",
    "https://images.lumacdn.com\\@evil.com",
    "https://images.lumacdn.com\n.evil.com",
    " https://images.lumacdn.com/a.png",
    "https://%69mages.lumacdn.com/a.png",
    "https://imagеs.lumacdn.com/a.png",
    "https://xn--test.lumacdn.com/a.png",
    "https://127.0.0.1",
    "https://2130706433",
    "https://0177.0.0.1",
    "https://0x7f000001",
    "https://127.1",
    "https://[::1]",
    "https://[::ffff:127.0.0.1]",
    "https://[::ffff:7f00:1]",
    "//images.lumacdn.com/a.png",
    "https://images.lumacdn.com/" + "x".repeat(2048),
  ])("rejects %s", (raw) => expect(() => previewImageUrl(raw)).toThrow());
});

describe("IP ranges", () => {
  it.each([
    "1.1.1.1",
    "8.8.8.8",
    "93.184.216.34",
    "100.63.255.255",
    "100.128.0.0",
    "172.15.255.255",
    "172.32.0.0",
    "169.253.255.255",
    "223.255.255.255",
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
  ])("allows public %s", (ip) => expect(isPublicAddress(ip)).toBe(true));
  it.each([
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.0",
    "100.127.255.255",
    "127.0.0.1",
    "127.255.255.255",
    "169.254.0.0",
    "169.254.255.255",
    "172.16.0.0",
    "172.31.255.255",
    "192.168.0.0",
    "192.168.255.255",
    "192.0.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "198.18.0.0",
    "198.19.255.255",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "239.255.255.255",
    "240.0.0.1",
    "255.255.255.255",
    "2130706433",
    "0177.0.0.1",
    "0x7f000001",
    "127.1",
    "0127.0.0.1",
    "garbage",
    "::",
    "::1",
    "0:0:0:0:0:0:0:1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:8.8.8.8",
    "::127.0.0.1",
    "fc00::1",
    "fdff:ffff::1",
    "fe80::1",
    "fe80::1%eth0",
    "fec0::1",
    "ff02::1",
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "2001::1",
    "2001:db8::1",
    "3fff::1",
    "[::1]",
  ])("refuses nonpublic or noncanonical %s", (ip) => expect(isPublicAddress(ip)).toBe(false));
});

describe("checked fetch", () => {
  it("checks every DNS answer before fetching and pins the selected address", async () => {
    const t = transport();
    await previewImage(COVER, t);
    expect(t.fetch).toHaveBeenCalledWith(new URL(COVER), publicIP, expect.any(AbortSignal));
    for (const addresses of [
      [],
      [publicIP, { address: "10.0.0.1", family: 4 }],
      [{ address: "93.184.216.34", family: 6 }],
    ]) {
      const blocked = transport();
      blocked.resolve = vi.fn(async () => addresses);
      await expect(previewImage(COVER, blocked)).rejects.toThrow("address");
      expect(blocked.fetch).not.toHaveBeenCalled();
    }
  });
  it("rechecks redirects and permits at most two", async () => {
    const t = transport();
    t.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/a.png" } }))
      .mockResolvedValueOnce(
        new Response(null, { status: 307, headers: { location: "https://images.lumacdn.com/b.png" } }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array(PNG), { headers: { "content-type": "image/png" } }));
    expect((await previewImage(COVER, t)).url.href).toBe("https://images.lumacdn.com/b.png");
    expect(t.resolve).toHaveBeenCalledTimes(3);
    t.fetch = vi.fn(async () => new Response(null, { status: 301, headers: { location: "/loop" } }));
    await expect(previewImage(COVER, t)).rejects.toThrow("redirects");
    expect(t.fetch).toHaveBeenCalledTimes(3);
  });
  it.each([
    "https://evil.com/a.png",
    "https://luma.com/a.png",
    "http://images.lumacdn.com/a.png",
    "https://images.lumacdn.com:8080/a.png",
    "https://images.lumacdn.com:443/a.png",
    "https://@images.lumacdn.com/a.png",
    "https://user@images.lumacdn.com/a.png",
    "https://127.1",
  ])("refuses redirect to %s", (location) => {
    const t = transport();
    t.fetch = vi.fn(async () => new Response(null, { status: 302, headers: { location } }));
    return expect(previewImage(COVER, t)).rejects.toThrow();
  });
  it("refuses a rebinding answer on a second request to the same host", async () => {
    const t = transport();
    t.resolve = vi
      .fn()
      .mockResolvedValueOnce([publicIP])
      .mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }]);
    t.fetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: "/again" } }));
    await expect(previewImage(COVER, t)).rejects.toThrow("address");
    expect(t.fetch).toHaveBeenCalledOnce();
  });
  it.each(["dns", "fetch", "body"])("enforces one 3-second deadline including %s", async (stage) => {
    vi.useFakeTimers();
    const t = transport();
    if (stage === "dns") t.resolve = () => new Promise(() => {});
    if (stage === "fetch") t.fetch = () => new Promise(() => {});
    if (stage === "body")
      t.fetch = async () => new Response(new ReadableStream(), { headers: { "content-type": "image/png" } });
    const result = expect(previewImage(COVER, t)).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(3000);
    await result;
  });
  it("rejects incorrect types, compressed bodies and status errors", async () => {
    for (const response of [
      new Response("<p>page</p>", { headers: { "content-type": "text/html" } }),
      new Response(new Uint8Array(PNG), { headers: { "content-type": "image/png", "content-encoding": "gzip" } }),
      new Response(new Uint8Array(PNG), { status: 500, headers: { "content-type": "image/png" } }),
    ]) {
      const t = transport();
      t.fetch = async () => response;
      await expect(previewImage(COVER, t)).rejects.toThrow();
    }
  });
  it("does not resolve a disallowed URL", async () => {
    const t = transport();
    await expect(fetchPreviewResource("https://evil.com", 1, [], t, { validate: previewImageUrl })).rejects.toThrow();
    expect(t.resolve).not.toHaveBeenCalled();
  });
});

describe("images", () => {
  it.each([
    ["image/png", PNG],
    ["image/jpeg", [255, 216, 255]],
    ["image/webp", [...Buffer.from("RIFF0000WEBP")]],
    ["image/gif", [...Buffer.from("GIF89a")]],
  ] as const)("accepts verified %s bytes", async (mime, bytes) => {
    expect((await previewImage(COVER, transport(new Uint8Array(bytes), mime))).mime).toBe(mime);
  });
  it("refuses SVG, MIME spoofing and oversized images", async () => {
    for (const [mime, body] of [
      ["image/svg+xml", "<svg/>"],
      ["image/png", "<script/>"],
      ["image/png", "a".repeat(1.5 * 1024 * 1024 + 1)],
      ["image/png", new Uint8Array([...PNG, ...new Uint8Array(1.5 * 1024 * 1024)])],
    ] as const) {
      await expect(previewImage(COVER, transport(body, mime))).rejects.toThrow();
    }
  });
  it("refuses a redirect from the image host to another host", async () => {
    const bounce = transport();
    bounce.fetch = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "https://evil.com/a.png" } }),
    );
    await expect(previewImage(COVER, bounce)).rejects.toThrow();
  });
  it("takes a stricter validator, Accept header, deadline and redirect limit when asked", async () => {
    vi.useFakeTimers();
    const t = transport();
    t.fetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: "/next" } }));
    const only = (raw: string) => {
      const url = new URL(raw);
      if (url.hostname !== "luma.com") throw new Error("not allowed");
      return url;
    };
    await expect(
      fetchPreviewResource("https://luma.com/a", 10, ["application/json"], t, {
        validate: only,
        accept: "application/json",
        maxRedirects: 0,
      }),
    ).rejects.toThrow("redirects");
    expect(t.fetch).toHaveBeenCalledOnce();
    expect(t.fetch).toHaveBeenCalledWith(expect.any(URL), publicIP, expect.any(AbortSignal), "application/json");
    await expect(fetchPreviewResource("https://partiful.com/a", 10, [], t, { validate: only })).rejects.toThrow();
    const slow = transport();
    slow.fetch = () => new Promise(() => {});
    const late = expect(
      fetchPreviewResource("https://luma.com/a", 10, [], slow, { validate: only, timeoutMs: 500 }),
    ).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(500);
    await late;
  });
  it("provides a concrete production transport", () => {
    expect(previewTransport.resolve).toBeTypeOf("function");
    expect(previewTransport.fetch).toBeTypeOf("function");
  });
});
