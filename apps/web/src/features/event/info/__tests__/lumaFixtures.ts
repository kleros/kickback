/**
 * Luma's public JSON (GET https://api.lu.ma/url?url=<slug>), as checked on 30 Nov 2026: the shapes the parser must
 * read. The cloud container cannot reach Luma, so these are written from the recorded answers.
 */

const COVER = "https://images.lumacdn.com/uploads/ma/6a1f0c2e-1b7d-4e55-9a51-1d2f0e7c9a11.png";
const SOCIAL = "https://images.lumacdn.com/event-social/ma/6a1f0c2e-social.png";
const AVATAR = "https://images.lumacdn.com/avatars/kl/3b9e1d7c-kleros.png";

const text = (t: string, marks?: unknown[]) => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });

function event(overrides: Record<string, unknown> = {}, data: Record<string, unknown> = {}) {
  return {
    kind: "event",
    data: {
      api_id: "evt-Pub1ic",
      start_at: "2026-12-03T18:00:00.000Z",
      event: {
        api_id: "evt-Pub1ic",
        name: "Kleros Builders Night",
        start_at: "2026-12-03T18:00:00.000Z",
        end_at: "2026-12-03T22:00:00.000Z",
        timezone: "America/Los_Angeles",
        cover_url: COVER,
        social_image_url: SOCIAL,
        location_type: "offline",
        geo_address_info: {
          mode: "shown",
          address: "Gray Area",
          full_address: "2665 Mission St, San Francisco, CA 94110, USA",
          city: "San Francisco",
          city_state: "San Francisco, CA",
          sublocality: "Mission District",
          country: "United States",
        },
        coordinate: { latitude: 37.7545, longitude: -122.4189 },
        geo_address_visibility: "public",
        visibility: "public",
        url: "cc7vxzrr",
        ...overrides,
      },
      description_mirror: {
        type: "doc",
        content: [
          paragraph(
            text("Join us for an evening of demos. "),
            text("Bring a laptop", [{ type: "bold" }]),
            text(" and "),
            text("read the docs", [{ type: "link", attrs: { href: "https://docs.kleros.io", target: "_blank" } }]),
            text("."),
          ),
          { type: "heading", attrs: { level: 2 }, content: [text("Schedule")] },
          {
            type: "bullet_list",
            content: [
              { type: "list_item", content: [paragraph(text("18:00 Doors open"))] },
              { type: "list_item", content: [paragraph(text("19:00 Talks"))] },
            ],
          },
          paragraph(text("First line"), { type: "hard_break" }, text("Second line", [{ type: "italic" }])),
        ],
      },
      hosts: [
        {
          api_id: "usr-1",
          name: "Kleros | Events",
          first_name: "Kleros",
          last_name: "Events",
          avatar_url: AVATAR,
        },
        { api_id: "usr-2", name: "", first_name: "Wei", last_name: "Wei", avatar_url: "https://evil.com/a.png" },
      ],
      calendar: { api_id: "cal-1", name: "Kleros" },
      ...data,
    },
  };
}

export const LUMA_IMAGES = { COVER, SOCIAL, AVATAR };

/** A public event with every field, its address public on Luma. */
export const lumaPublicFull = event();

/** Verified on luma.com/cc7vxzrr: public, but the address is for registered guests (only the area is sent). */
export const lumaPublicNoGeo = event({
  name: "Mission Meetup",
  geo_address_visibility: "guests-only",
  geo_address_info: {
    mode: "obfuscated",
    city: "San Francisco",
    city_state: "San Francisco, CA",
    sublocality: "Mission District",
    country: "United States",
    country_code: "US",
    region: "California",
    region_short: "CA",
  },
  // sent even then: never shown
  coordinate: { latitude: 37.7598, longitude: -122.4114 },
});

/** Like luma.com/eprlj5e3: a private test event, location to be announced, two hosts. */
export const lumaPrivate = event(
  {
    name: "Private dinner",
    visibility: "private",
    geo_address_info: null,
    coordinate: null,
    location_type: "offline",
  },
  {
    hosts: [
      { api_id: "usr-1", name: "Kleros | Events", avatar_url: AVATAR },
      { api_id: "usr-3", name: "Second host", avatar_url: AVATAR },
    ],
  },
);

export const lumaOnline = event({
  location_type: "online",
  geo_address_info: null,
  coordinate: null,
  geo_address_visibility: "public",
});

function deep(levels: number): unknown {
  let node: unknown = text("bottom");
  for (let i = 0; i < levels; i++) node = { type: "blockquote", content: [node] };
  return node;
}

/** Everything a hostile or broken page could send. */
export const lumaMalicious = event(
  {
    name: "<script>alert(1)</script>\u0000Evil‮ name",
    cover_url: "https://evil.com/cover.png",
    social_image_url: "javascript:alert(1)",
    timezone: "Not/A Zone;",
    start_at: "not a date",
    geo_address_info: {
      full_address: `<img src=x onerror=alert(1)>${"x".repeat(400)}`,
    },
    coordinate: { latitude: 999, longitude: "oops" },
  },
  {
    description_mirror: {
      type: "doc",
      content: [
        paragraph(
          text("click", [{ type: "link", attrs: { href: "javascript:alert(1)" } }]),
          text(" here", [{ type: "link", attrs: { href: "http://plain.example" } }]),
          text(" <script>alert(2)</script>"),
        ),
        deep(50),
        ...Array.from({ length: 10_000 }, (_, i) => paragraph(text(`para ${i} `.repeat(3)))),
      ],
    },
    hosts: Array.from({ length: 30 }, (_, i) => ({
      name: `Host ${i}`,
      avatar_url: "https://images.lumacdn.com/a.png",
    })),
  },
);

export const lumaWrongKind = { kind: "calendar", data: { calendar: { name: "Kleros" } } };
