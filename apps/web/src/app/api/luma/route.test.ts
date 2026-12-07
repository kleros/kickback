// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

import { lumaPrivate, lumaPublicFull, lumaPublicNoGeo } from "@/features/event/info/__tests__/lumaFixtures";
import { clearLumaMemo } from "@/features/event/info/luma";
import { previewTransport } from "@/features/event/info/preview";

import { dynamic, GET, runtime } from "./route";

const publicIP = { address: "93.184.216.34", family: 4 };
const json = (body: unknown) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });
const ask = (url: string) => GET(new Request(`https://app.test/api/luma?url=${encodeURIComponent(url)}`));

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearLumaMemo();
});

it("answers a public event's details with CDN caching, asking api.lu.ma only", async () => {
  const dns = vi.spyOn(previewTransport, "resolve").mockResolvedValue([publicIP]);
  const fetch = vi.spyOn(previewTransport, "fetch").mockImplementation(async () => json(lumaPublicFull));
  expect(runtime).toBe("nodejs");
  expect(dynamic).toBe("force-dynamic");
  const response = await ask("https://luma.com/cc7vxzrr");
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.visibility).toBe("public");
  expect(body.details.name).toBe("Kleros Builders Night");
  expect(dns).toHaveBeenCalledWith("api.lu.ma");
  expect(fetch.mock.calls[0]![0].href).toBe("https://api.lu.ma/url?url=cc7vxzrr");
  // stale for at most 5 more minutes: an event made private stops showing its details soon
  expect(response.headers.get("Cache-Control")).toBe("public, max-age=60, s-maxage=300, stale-while-revalidate=300");
  expect(response.headers.get("Netlify-CDN-Cache-Control")).toBe(
    "public, s-maxage=300, stale-while-revalidate=300, durable",
  );
  expect(response.headers.get("Netlify-Vary")).toBe("query=url");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
});

it("keeps the guests-only address off the answer", async () => {
  vi.spyOn(previewTransport, "resolve").mockResolvedValue([publicIP]);
  vi.spyOn(previewTransport, "fetch").mockImplementation(async () => json(lumaPublicNoGeo));
  const text = await (await ask("https://luma.com/cc7vxzrr")).text();
  expect(text).toContain("Mission District, San Francisco, CA");
  expect(text).not.toContain("37.7598");
});

it("answers only the visibility, name and times for a private event", async () => {
  vi.spyOn(previewTransport, "resolve").mockResolvedValue([publicIP]);
  vi.spyOn(previewTransport, "fetch").mockImplementation(async () => json(lumaPrivate));
  const response = await ask("https://luma.com/eprlj5e3");
  const body = await response.json();
  expect(body.visibility).toBe("private");
  expect(Object.keys(body).sort()).toEqual(["basics", "visibility"]);
  expect(Object.keys(body.basics).sort()).toEqual(["endAt", "name", "startAt", "timezone"]);
});

it("answers 502 for a refused link, a redirect, an oversized body or a slow Luma, without a request for a bad link", async () => {
  const dns = vi.spyOn(previewTransport, "resolve").mockResolvedValue([publicIP]);
  const fetch = vi.spyOn(previewTransport, "fetch");
  for (const url of ["https://evil.com/abc", "https://luma.com/home", "https://luma.com/abc?tk=1", ""]) {
    const response = await ask(url);
    expect(response.status).toBe(502);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=30");
    expect(await response.json()).toEqual({ error: "Luma details unavailable." });
  }
  expect(dns).not.toHaveBeenCalled();

  fetch.mockImplementationOnce(
    async () => new Response(null, { status: 301, headers: { location: "https://api.lu.ma/url?url=other" } }),
  );
  expect((await ask("https://luma.com/one")).status).toBe(502);
  fetch.mockImplementationOnce(async () => json("x".repeat(256 * 1024 + 1)));
  expect((await ask("https://luma.com/two")).status).toBe(502);

  vi.useFakeTimers();
  fetch.mockImplementationOnce(() => new Promise(() => {}));
  const slow = ask("https://luma.com/three");
  await vi.advanceTimersByTimeAsync(2500);
  expect((await slow).status).toBe(502);
});

it("refuses any parameter other than one url, without asking Luma", async () => {
  const dns = vi.spyOn(previewTransport, "resolve").mockResolvedValue([publicIP]);
  vi.spyOn(previewTransport, "fetch").mockImplementation(async () => json(lumaPublicFull));
  const url = encodeURIComponent("https://luma.com/cc7vxzrr");
  for (const query of [`url=${url}&x=1`, `x=1&url=${url}`, `url=${url}&url=${url}`, "", "x=1"]) {
    const response = await GET(new Request(`https://app.test/api/luma?${query}`));
    expect(response.status).toBe(502);
  }
  expect(dns).not.toHaveBeenCalled();
  expect((await GET(new Request(`https://app.test/api/luma?url=${url}`))).status).toBe(200);
});

it("fails closed when Luma cannot be asked, never answering details", async () => {
  vi.spyOn(previewTransport, "resolve").mockResolvedValue([publicIP]);
  vi.spyOn(previewTransport, "fetch").mockImplementation(async () => {
    throw new Error("down");
  });
  const response = await ask("https://luma.com/cc7vxzrr");
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "Luma details unavailable." });
});
