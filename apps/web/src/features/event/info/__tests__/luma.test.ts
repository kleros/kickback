// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  blocksText,
  cutBlocks,
  linkedContracts,
  linksBack,
  LUMA_LIMITS,
  openingBlocks,
  openingText,
  parseDescription,
  readLumaResult,
  type LumaResult,
} from "@/lib/luma";

import { clearLumaMemo, fetchLuma, lumaApiCheck, lumaApiUrl, lumaDetails, lumaSlug, parseLuma } from "../luma";
import type { PreviewTransport } from "../preview";
import {
  LUMA_IMAGES,
  lumaMalicious,
  lumaOnline,
  lumaPrivate,
  lumaPublicFull,
  lumaPublicNoGeo,
  lumaWrongKind,
} from "./lumaFixtures";

const proxy = (url: string) => `/api/preview/image?url=${encodeURIComponent(url)}`;
const details = (json: unknown) => {
  const result = parseLuma(json);
  if (result.visibility !== "public") throw new Error("expected public");
  return result.details;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearLumaMemo();
});

describe("parseLuma", () => {
  it("reads a public event field by field", () => {
    const d = details(lumaPublicFull);
    expect(d.name).toBe("Kleros Builders Night");
    expect(d.startAt).toBe(Date.parse("2026-12-03T18:00:00.000Z") / 1000);
    expect(d.endAt).toBe(Date.parse("2026-12-03T22:00:00.000Z") / 1000);
    expect(d.timezone).toBe("America/Los_Angeles");
    expect(d.cover).toBe(proxy(LUMA_IMAGES.COVER));
    expect(d.social).toBe(proxy(LUMA_IMAGES.SOCIAL));
    expect(d.hosts).toEqual([
      { name: "Kleros | Events", avatar: proxy(LUMA_IMAGES.AVATAR) },
      // no name: first and last name; a picture off Luma's CDN is dropped
      { name: "Wei Wei", avatar: null },
    ]);
    // the venue's name as Luma titles it, and a Maps search for the named place (a place card, not a bare pin)
    expect(d.venue).toEqual({
      title: "Gray Area",
      place: "2665 Mission St, San Francisco, CA 94110, USA",
      mapQuery: "Gray Area, 2665 Mission St, San Francisco, CA 94110, USA",
      online: false,
      guestsOnly: false,
    });
    expect(d.moreHosts).toBe(0);
    expect(d.description).toEqual([
      {
        kind: "p",
        content: [
          { text: "Join us for an evening of demos. " },
          { text: "Bring a laptop", bold: true },
          { text: " and " },
          { text: "read the docs", href: "https://docs.kleros.io" },
          { text: "." },
        ],
      },
      { kind: "h", content: [{ text: "Schedule" }] },
      { kind: "li", content: [{ text: "18:00 Doors open" }] },
      { kind: "li", content: [{ text: "19:00 Talks" }] },
      { kind: "p", content: [{ text: "First line\n" }, { text: "Second line", italic: true }] },
    ]);
  });

  it("shows only the area when Luma keeps the address for registered guests, never the coordinates", () => {
    const d = details(lumaPublicNoGeo);
    expect(d.venue).toEqual({
      title: null,
      place: "Mission District, San Francisco, CA",
      mapQuery: null,
      online: false,
      guestsOnly: true,
    });
    expect(JSON.stringify(d)).not.toContain("37.7598");
    expect(JSON.stringify(d)).not.toContain("-122.4114");
  });

  it("searches the named place on the map, with or without coordinates", () => {
    const event = structuredClone(lumaPublicFull);
    (event.data.event as Record<string, unknown>).coordinate = null;
    expect(details(event).venue?.mapQuery).toBe("Gray Area, 2665 Mission St, San Francisco, CA 94110, USA");
  });

  it("gives no separate venue name when the address already starts with it", () => {
    const event = structuredClone(lumaPublicFull);
    const geo = (event.data.event as Record<string, unknown>).geo_address_info as Record<string, unknown>;
    geo.address = "2665 Mission St";
    const venue = details(event).venue;
    expect(venue?.title).toBeNull();
    expect(venue?.mapQuery).toBe("2665 Mission St, San Francisco, CA 94110, USA");
  });

  it("searches the address alone when the name and address together are too long", () => {
    const event = structuredClone(lumaPublicFull);
    const geo = (event.data.event as Record<string, unknown>).geo_address_info as Record<string, unknown>;
    geo.address = "The Very Long Venue Name ".repeat(4).trim();
    geo.full_address = `${"1 Long Street, ".repeat(12)}San Francisco`;
    const venue = details(event).venue;
    expect(venue?.title).toBe(geo.address);
    expect(venue?.mapQuery).toBe(venue?.place);
  });

  it("counts the hosts beyond the first eight instead of dropping them", () => {
    const event = structuredClone(lumaPublicFull);
    (event.data as Record<string, unknown>).hosts = Array.from({ length: 12 }, (_, i) => ({
      name: `Host number ${i + 1}`,
    }));
    const d = details(event);
    expect(d.hosts).toHaveLength(8);
    expect(d.moreHosts).toBe(4);
    // kept through the site's answer, a forged count is not
    expect(
      (
        readLumaResult(JSON.parse(JSON.stringify({ visibility: "public", details: d }))) as LumaResult & {
          visibility: "public";
        }
      ).details.moreHosts,
    ).toBe(4);
    for (const bad of [-3, 1.5, "4", null]) {
      const r = readLumaResult({ visibility: "public", details: { ...d, moreHosts: bad } });
      if (r.visibility !== "public") throw new Error("expected public");
      expect(r.details.moreHosts).toBe(0);
    }
    // more than eight hosts in the answer itself: the extra ones are counted, not dropped
    const r = readLumaResult({
      visibility: "public",
      details: { ...d, hosts: Array.from({ length: 10 }, (_, i) => ({ name: `H${i}` })), moreHosts: 4 },
    });
    if (r.visibility !== "public") throw new Error("expected public");
    expect(r.details.hosts).toHaveLength(8);
    expect(r.details.moreHosts).toBe(6);
  });

  it("says Online for an online event, with no map", () => {
    expect(details(lumaOnline).venue).toEqual({
      title: null,
      place: "Online",
      mapQuery: null,
      online: true,
      guestsOnly: false,
    });
  });

  it("gives a private event only its name and times (what its Luma page shows anyone with the link)", () => {
    const basicsOnly = (result: ReturnType<typeof parseLuma>) => {
      expect(result.visibility).toBe("private");
      expect(Object.keys(result).sort()).toEqual(["basics", "visibility"]);
      if (result.visibility === "private")
        expect(Object.keys(result.basics ?? {}).sort()).toEqual(["endAt", "name", "startAt", "timezone"]);
    };
    basicsOnly(parseLuma(lumaPrivate));
    for (const visibility of [undefined, "unlisted", "Public", "members-only", 1, null]) {
      const event = structuredClone(lumaPublicFull);
      (event.data.event as Record<string, unknown>).visibility = visibility;
      const result = parseLuma(event);
      basicsOnly(result);
      // never the cover, description, hosts or venue
      expect(JSON.stringify(result)).not.toMatch(/lumacdn|cover|description|hosts|venue|address/i);
    }
  });

  it("throws only when it is not an event", () => {
    expect(() => parseLuma(lumaWrongKind)).toThrow();
    for (const bad of [null, "x", [], { kind: "event" }, { kind: "event", data: { event: "x" } }])
      expect(() => parseLuma(bad)).toThrow();
    // an event with nothing else is read as empty fields
    expect(parseLuma({ kind: "event", data: { event: { visibility: "public" } } })).toEqual({
      visibility: "public",
      details: {
        name: null,
        startAt: null,
        endAt: null,
        timezone: null,
        cover: null,
        social: null,
        description: [],
        hosts: [],
        moreHosts: 0,
        venue: null,
        linked: [],
      },
    });
  });

  it("refuses hostile links, pictures, characters and oversized documents", () => {
    const d = details(lumaMalicious);
    // text stays text (React escapes it); control and direction characters become spaces
    expect(d.name).toBe("<script>alert(1)</script> Evil name");
    expect(d.cover).toBeNull();
    expect(d.social).toBeNull();
    expect(d.timezone).toBeNull();
    expect(d.startAt).toBeNull();
    // a public venue without valid coordinates: the address, cut at 200 characters
    expect(d.venue?.place.length).toBe(200);
    expect(d.venue?.mapQuery).toBe(d.venue?.place);
    const first = d.description[0]!;
    expect(first.content.every((run) => run.href === undefined)).toBe(true);
    expect(blocksText([first])).toBe("click here <script>alert(2)</script>");
    expect(d.description.length).toBeLessThanOrEqual(LUMA_LIMITS.blocks);
    expect(blocksText(d.description).length).toBeLessThanOrEqual(LUMA_LIMITS.chars + LUMA_LIMITS.blocks);
    // deeper than 20 levels is not read
    expect(blocksText(d.description)).not.toContain("bottom");
    expect(d.hosts).toHaveLength(LUMA_LIMITS.hosts);
    expect(JSON.stringify(d)).not.toMatch(/javascript:|evil\.com/);
  });
});

describe("Luma links", () => {
  it.each([
    ["https://luma.com/cc7vxzrr", "cc7vxzrr"],
    ["https://lu.ma/eprlj5e3", "eprlj5e3"],
    ["https://www.luma.com/proof-of-presence-local/", "proof-of-presence-local"],
    ["https://luma.com/event/evt-AbC123", "event/evt-AbC123"],
  ])("reads the slug of %s", (url, slug) => expect(lumaSlug(url)).toBe(slug));

  it.each([
    "https://luma.com/abc?tk=secret",
    "https://luma.com/abc#x",
    "https://evil.com/abc",
    "https://luma.com.evil.com/abc",
    "http://luma.com/abc",
    "https://luma.com/home",
    "https://luma.com/calendar/x",
    "https://luma.com/",
    "https://luma.com/a/b",
    "https://luma.com/" + "a".repeat(65),
    "https://user@luma.com/abc",
    "luma.com/abc",
  ])("refuses %s", (url) => expect(() => lumaSlug(url)).toThrow());

  it("always asks api.lu.ma, with the slug as a parameter", () => {
    const url = lumaApiUrl("cc7vxzrr");
    expect(url.href).toBe("https://api.lu.ma/url?url=cc7vxzrr");
    expect(lumaApiUrl("a/../../evil.com?x=1#y").hostname).toBe("api.lu.ma");
    expect(lumaApiUrl("a/../../evil.com?x=1#y").pathname).toBe("/url");
    for (const raw of [
      "https://evil.com/url",
      "https://api.lu.ma:8443/url",
      "https://u@api.lu.ma/url",
      "http://api.lu.ma/url",
      "https://api.lu.ma/other",
      "https://lu.ma/url",
    ])
      expect(() => lumaApiCheck(raw)).toThrow();
  });
});

const publicIP = { address: "93.184.216.34", family: 4 };
const jsonTransport = (body: unknown, init: ResponseInit = {}): PreviewTransport => ({
  resolve: vi.fn(async () => [publicIP]),
  fetch: vi.fn(
    async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        headers: { "content-type": "application/json; charset=utf-8" },
        ...init,
      }),
  ),
});

describe("fetchLuma", () => {
  it("asks api.lu.ma for JSON with the bare slug", async () => {
    const t = jsonTransport(lumaPublicFull);
    const result = await fetchLuma("https://luma.com/cc7vxzrr", t);
    expect(result.visibility).toBe("public");
    expect(t.fetch).toHaveBeenCalledWith(
      new URL("https://api.lu.ma/url?url=cc7vxzrr"),
      publicIP,
      expect.any(AbortSignal),
      "application/json",
    );
  });

  it("follows no redirect, takes only JSON under 256 KB, and gives up after 2.5 s", async () => {
    const bounce = jsonTransport("");
    bounce.fetch = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "https://api.lu.ma/url?url=x" } }),
    );
    await expect(fetchLuma("https://luma.com/abc", bounce)).rejects.toThrow("redirects");
    await expect(
      fetchLuma("https://luma.com/abc", jsonTransport("<html>", { headers: { "content-type": "text/html" } })),
    ).rejects.toThrow();
    await expect(fetchLuma("https://luma.com/abc", jsonTransport("x".repeat(256 * 1024 + 1)))).rejects.toThrow("size");
    await expect(fetchLuma("https://luma.com/abc", jsonTransport("{not json"))).rejects.toThrow();
    const local = jsonTransport(lumaPublicFull);
    local.resolve = vi.fn(async () => [{ address: "127.0.0.1", family: 4 }]);
    await expect(fetchLuma("https://luma.com/abc", local)).rejects.toThrow("address");
    expect(local.fetch).not.toHaveBeenCalled();
    vi.useFakeTimers();
    const slow = jsonTransport("");
    slow.fetch = () => new Promise(() => {});
    const late = expect(fetchLuma("https://luma.com/abc", slow)).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(2500);
    await late;
  });

  it("refuses a link that is not a Luma event page without any request", async () => {
    const t = jsonTransport(lumaPublicFull);
    await expect(fetchLuma("https://evil.com/abc", t)).rejects.toThrow();
    await expect(fetchLuma("https://luma.com/abc?tk=1", t)).rejects.toThrow();
    expect(t.resolve).not.toHaveBeenCalled();
  });

  it("remembers an answer for 5 minutes", async () => {
    const t = jsonTransport(lumaPublicFull);
    await lumaDetails("https://luma.com/abc", t, 0);
    await lumaDetails("https://lu.ma/abc", t, 60_000);
    expect(t.fetch).toHaveBeenCalledOnce();
    await lumaDetails("https://luma.com/abc", t, 5 * 60_000 + 1);
    expect(t.fetch).toHaveBeenCalledTimes(2);
  });

  it("remembers a failure for a minute, and shares a request already in flight", async () => {
    const dead = jsonTransport("{not json");
    await expect(lumaDetails("https://luma.com/dead", dead, 0)).rejects.toThrow();
    await expect(lumaDetails("https://luma.com/dead", dead, 30_000)).rejects.toThrow();
    expect(dead.fetch).toHaveBeenCalledOnce();
    await expect(lumaDetails("https://luma.com/dead", dead, 60_001)).rejects.toThrow();
    expect(dead.fetch).toHaveBeenCalledTimes(2);
    const t = jsonTransport(lumaPublicFull);
    const all = await Promise.all(Array.from({ length: 20 }, () => lumaDetails("https://luma.com/same", t, 0)));
    expect(t.fetch).toHaveBeenCalledOnce();
    expect(all.every((r) => r === all[0])).toBe(true);
  });
});

describe("description helpers", () => {
  const blocks = details(lumaPublicFull).description;

  it("leaves a short description whole", () => {
    expect(cutBlocks(blocks, 1000)).toEqual({ blocks, cut: false });
  });

  it("cuts a long one at a space, marked with an ellipsis", () => {
    const { blocks: short, cut } = cutBlocks(blocks, 40);
    expect(cut).toBe(true);
    expect(blocksText(short)).toBe("Join us for an evening of demos. Bring a…");
    // marks and links survive the cut
    expect(short[0]!.content[1]).toEqual({ text: "Bring a…", bold: true });
  });

  it("checks the site's own answer again in the browser", () => {
    const answer: LumaResult = parseLuma(lumaPublicFull);
    expect(readLumaResult(JSON.parse(JSON.stringify(answer)))).toEqual(answer);
    expect(readLumaResult({ visibility: "private", details: { name: "x" } })).toEqual({ visibility: "private" });
    expect(readLumaResult(null)).toEqual({ visibility: "private" });
    const tampered = readLumaResult({
      visibility: "public",
      details: {
        name: "x",
        cover: "https://evil.com/a.png",
        social: "javascript:alert(1)",
        hosts: [{ name: "h", avatar: "https://evil.com/b.png" }],
        description: [
          { kind: "script", content: [{ text: "x" }] },
          { kind: "p", content: [{ text: "a", href: "javascript:x" }] },
        ],
        venue: { title: "Forged name", place: "Somewhere", mapQuery: "1,2", guestsOnly: true },
      },
    });
    if (tampered.visibility !== "public") throw new Error("expected public");
    expect(tampered.details.cover).toBeNull();
    expect(tampered.details.social).toBeNull();
    expect(tampered.details.hosts).toEqual([{ name: "h", avatar: null }]);
    expect(tampered.details.description).toEqual([{ kind: "p", content: [{ text: "a" }] }]);
    expect(tampered.details.venue).toEqual({
      title: null,
      place: "Somewhere",
      mapQuery: null,
      online: false,
      guestsOnly: true,
    });
  });
});

describe("deposit pages the description links to", () => {
  const A = "0xB09bAAC512ba7D24541bB98a52bd01888B2778f7";
  const B = "0x1111111111111111111111111111111111111111";
  const withDescription = (...content: unknown[]) =>
    structuredClone({
      ...lumaPublicFull,
      data: { ...lumaPublicFull.data, description_mirror: { type: "doc", content } },
    });
  const para = (text: string, href?: string) => ({
    type: "paragraph",
    content: [{ type: "text", text, ...(href ? { marks: [{ type: "link", attrs: { href } }] } : {}) }],
  });

  it("finds the organiser's deposit line, linked or typed out, in any case", () => {
    const d = details(
      withDescription(
        para("To register, send the refundable deposit here", `https://kickback.kleros.io/event/${A}?from=12`),
        para(`Or paste https://kickback.kleros.io/event/${B.toUpperCase().replace("0X", "0x")}`),
      ),
    );
    // two deposit pages named: only the one on the deposit line counts
    expect(d.linked).toEqual([A.toLowerCase()]);
    expect(linksBack(d, A)).toBe(true);
    expect(linksBack(d, A.toLowerCase())).toBe(true);
    expect(linksBack(d, B)).toBe(false);
    expect(linksBack(d, "0x2222222222222222222222222222222222222222")).toBe(false);
  });

  it("does not vouch for a copycat page the organiser warns about", () => {
    const d = details(
      withDescription(
        para("To register, send the refundable deposit here", `https://kickback.kleros.io/event/${A}`),
        para(`Do NOT use https://kickback.kleros.io/event/${B}, it is not ours.`),
      ),
    );
    expect(linksBack(d, A)).toBe(true);
    expect(linksBack(d, B)).toBe(false);
    // a single page named anywhere is the event's own link, whatever the wording
    const one = details(withDescription(para(`Deposit: https://kickback.kleros.io/event/${B}`)));
    expect(linksBack(one, B)).toBe(true);
  });

  it("reads the whole description, past the part the page shows", () => {
    const long = Array.from({ length: 300 }, (_, i) => para(`para ${i} `.repeat(10)));
    const d = details(withDescription(...long, para(`Deposit: https://kickback.kleros.io/event/${A}`)));
    expect(blocksText(d.description)).not.toContain("Deposit:");
    expect(linkedContracts(lumaPublicFull.data.description_mirror)).toEqual([]);
    expect(d.linked).toEqual([A.toLowerCase()]);
  });

  it("needs a whole address after /event/, and nothing longer", () => {
    expect(linkedContracts(para(`https://x.example/event/${A}0`))).toEqual([]);
    expect(linkedContracts(para(`https://x.example/event/${A.slice(0, -1)}`))).toEqual([]);
    expect(linkedContracts(para(`https://x.example/events/${A}`))).toEqual([]);
    expect(linkedContracts(para(A))).toEqual([]);
  });

  it("drops anything odd from the site's answer in the browser", () => {
    const read = readLumaResult({
      visibility: "public",
      details: { name: "x", linked: [A.toLowerCase(), A, "0x12", 5, null] },
    });
    if (read.visibility !== "public") throw new Error("expected public");
    expect(read.details.linked).toEqual([A.toLowerCase()]);
    const missing = readLumaResult({ visibility: "public", details: { name: "x" } });
    if (missing.visibility !== "public") throw new Error("expected public");
    expect(missing.details.linked).toEqual([]);
  });
});

describe("numbered lists", () => {
  const item = (text: string) => ({
    type: "list_item",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
  const doc = {
    type: "doc",
    content: [
      { type: "ordered_list", attrs: { order: 1 }, content: [item("Deposit"), item("Check in at the door")] },
      { type: "bullet_list", content: [item("Bring a laptop")] },
    ],
  };

  it("marks the items of a numbered list, and only those", () => {
    expect(parseDescription(doc)).toEqual([
      { kind: "li", content: [{ text: "Deposit" }], ordered: true },
      { kind: "li", content: [{ text: "Check in at the door" }], ordered: true },
      { kind: "li", content: [{ text: "Bring a laptop" }] },
    ]);
  });

  it("keeps the mark through the browser's check, and only on list items", () => {
    const description = parseDescription(doc);
    const answer = { visibility: "public", details: { name: "x", description } };
    const read = readLumaResult(JSON.parse(JSON.stringify(answer)));
    if (read.visibility !== "public") throw new Error("expected public");
    expect(read.details.description).toEqual(description);
    const forged = readLumaResult({
      visibility: "public",
      details: { name: "x", description: [{ kind: "p", ordered: true, content: [{ text: "a" }] }] },
    });
    if (forged.visibility !== "public") throw new Error("expected public");
    expect(forged.details.description).toEqual([{ kind: "p", content: [{ text: "a" }] }]);
  });
});

describe("the description's opening", () => {
  const p = (...content: { text: string; href?: string; bold?: true }[]) => ({ kind: "p" as const, content });
  const LINK = "https://kickback.kleros.io/event/0xb09baac512ba7d24541bb98a52bd01888b2778f7";

  it("keeps only the first paragraph, skipping headings and the deposit line", () => {
    const blocks = [
      { kind: "h" as const, content: [{ text: "About" }] },
      p({ text: "To register, send the refundable deposit here: " }, { text: LINK, href: LINK }),
      p({ text: "An evening of demos." }),
      p({ text: "More later." }),
    ];
    expect(openingBlocks(blocks)).toEqual([p({ text: "An evening of demos." })]);
  });

  it("cuts a long opening at its last full sentence, keeping links and bold", () => {
    const first = "A".repeat(200) + ". ";
    const out = openingBlocks([p({ text: first }, { text: "B".repeat(300), bold: true }, { text: ". End." })], 360);
    expect(blocksText(out)).toBe("A".repeat(200) + ".");
  });

  it("cuts at a word with … when there is no sentence end", () => {
    const out = openingBlocks([p({ text: "word ".repeat(100) })], 40);
    expect(blocksText(out)).toBe("word word word word word word word word…");
  });

  it("is empty when the description is only the deposit line", () => {
    expect(openingBlocks([p({ text: `To register, send the refundable deposit here: ${LINK}` })])).toEqual([]);
    expect(openingText(`Then paste your deposit link into the registration question in Luma.`)).toBe("");
  });

  it("takes a plain description's first paragraph", () => {
    expect(openingText(`\n\nFirst paragraph,\nstill first.\n\nSecond.`)).toBe("First paragraph,\nstill first.");
  });
});
