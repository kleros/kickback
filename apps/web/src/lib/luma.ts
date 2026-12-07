import { eventInfoLinkUrl, LUMA_URL } from "@kickback/core";

/**
 * An event's details as its Luma page shows them, read from Luma's public JSON (api.lu.ma/url) on the server and
 * passed to the pages as plain data: never HTML. Only a public Luma event has details; anything else is private.
 */

/** A run of text in the description: a link only when it is a plain https link. */
export interface LumaInline {
  text: string;
  href?: string;
  bold?: boolean;
  italic?: boolean;
}
/** A paragraph, a heading or a list item of the description. */
export interface LumaBlock {
  kind: "p" | "h" | "li";
  content: LumaInline[];
  /** A list item of a numbered list (1., 2., 3.). */
  ordered?: true;
}
export interface LumaHost {
  name: string;
  /** Through the site's image proxy, or null. */
  avatar: string | null;
}
export interface LumaVenue {
  /** The venue's name as Luma titles it (e.g. "Gray Area"), only when the address is public. */
  title: string | null;
  /** The full address (public on Luma), only the area (Luma shows the address to registered guests only), or "Online". */
  place: string;
  /** What the map searches for: the named place, or coordinates when there is no usable text; only when Luma shows the address to everyone. */
  mapQuery: string | null;
  online: boolean;
  /** Luma shows the exact address to registered guests only: the place is the area. */
  guestsOnly: boolean;
}
export interface LumaDetails {
  name: string | null;
  /** Unix seconds. */
  startAt: number | null;
  endAt: number | null;
  timezone: string | null;
  /** Through the site's image proxy. */
  cover: string | null;
  social: string | null;
  description: LumaBlock[];
  hosts: LumaHost[];
  /** Named hosts beyond the first LUMA_LIMITS.hosts, shown as "+N more". */
  moreHosts: number;
  venue: LumaVenue | null;
  /**
   * Lower-case contract addresses the whole description links to as /event/<address> (the organiser's "send the
   * deposit here" line), read before the description is cut. A guest page shows Luma's details only when its own
   * contract is one of them.
   */
  linked: string[];
}
/** What any holder of the link sees on Luma even for a private event: only for filling in the create form. */
export interface LumaBasics {
  name: string | null;
  /** Unix seconds. */
  startAt: number | null;
  endAt: number | null;
  timezone: string | null;
}
export type LumaResult =
  { visibility: "public"; details: LumaDetails } | { visibility: "private"; basics?: LumaBasics };

export const LUMA_LIMITS = { depth: 20, blocks: 200, chars: 6000, nodes: 20_000, hosts: 8, linked: 20 } as const;
const IMAGE_PROXY = "/api/preview/image?url=";

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu;

/** A single line: invisible characters become spaces, runs of space collapse, cut at `max`. */
export function cleanLine(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(INVISIBLE, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
  return text || null;
}

/** Description text: line breaks are kept, every other invisible character becomes a space. */
function cleanRun(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]/g, " ")
    .replace(INVISIBLE, (c) => (c === "\n" ? "\n" : " "))
    .replace(/ {2,}/g, " ");
}

/** A Luma picture (images.lumacdn.com only) as a path through the site's image proxy, or null. */
export function lumaImage(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || !/^https:\/\/images\.lumacdn\.com\//.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "images.lumacdn.com" || url.port || url.username) return null;
    if (url.password || /\s|\\/.test(value)) return null;
    return `${IMAGE_PROXY}${encodeURIComponent(url.href)}`;
  } catch {
    return null;
  }
}

function safeHref(value: unknown): string | undefined {
  try {
    const href = eventInfoLinkUrl(value);
    return new URL(href).protocol === "https:" ? href : undefined;
  } catch {
    return undefined;
  }
}

function unix(value: unknown): number | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function zone(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(value)) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

interface Walk {
  blocks: LumaBlock[];
  chars: number;
  nodes: number;
}

/** The inline runs under `nodes`: text with its marks, a hard break as a line break, anything else as its text. */
function inlines(nodes: unknown, depth: number, walk: Walk, out: LumaInline[]) {
  if (!Array.isArray(nodes) || depth > LUMA_LIMITS.depth) return;
  for (const node of nodes) {
    if (walk.chars >= LUMA_LIMITS.chars || ++walk.nodes > LUMA_LIMITS.nodes) return;
    if (!isObject(node)) continue;
    if (node.type === "hard_break") {
      out.push({ text: "\n" });
      walk.chars++;
    } else if (node.type === "text" && typeof node.text === "string") {
      const text = cleanRun(node.text).slice(0, LUMA_LIMITS.chars - walk.chars);
      if (!text) continue;
      const run: LumaInline = { text };
      for (const mark of Array.isArray(node.marks) ? node.marks.slice(0, 8) : []) {
        if (!isObject(mark)) continue;
        if (mark.type === "link" && isObject(mark.attrs)) {
          const href = safeHref(mark.attrs.href);
          if (href) run.href = href;
        } else if (mark.type === "bold" || mark.type === "strong") run.bold = true;
        else if (mark.type === "italic" || mark.type === "em") run.italic = true;
      }
      out.push(run);
      walk.chars += text.length;
    } else {
      // a paragraph inside a list item, or a node Luma may add later: its text, on its own line
      if (out.length && (node.type === "paragraph" || node.type === "heading")) out.push({ text: "\n" });
      inlines(node.content, depth + 1, walk, out);
    }
  }
}

function push(walk: Walk, kind: LumaBlock["kind"], content: LumaInline[], extra: { ordered?: true } = {}) {
  // merge neighbouring runs with the same marks, and drop a block that is only space
  const merged: LumaInline[] = [];
  for (const run of content) {
    const last = merged[merged.length - 1];
    if (last && last.href === run.href && !!last.bold === !!run.bold && !!last.italic === !!run.italic)
      last.text += run.text;
    else merged.push({ ...run });
  }
  if (merged.length && merged[0]!.text) merged[0]!.text = merged[0]!.text.replace(/^\s+/, "");
  const last = merged[merged.length - 1];
  if (last) last.text = last.text.replace(/\s+$/, "");
  const content2 = merged.filter((run) => run.text);
  if (content2.length && walk.blocks.length < LUMA_LIMITS.blocks)
    walk.blocks.push({ kind, content: content2, ...extra });
}

function blocks(node: unknown, depth: number, walk: Walk) {
  if (
    !isObject(node) ||
    depth > LUMA_LIMITS.depth ||
    walk.blocks.length >= LUMA_LIMITS.blocks ||
    walk.chars >= LUMA_LIMITS.chars ||
    ++walk.nodes > LUMA_LIMITS.nodes
  )
    return;
  const type = node.type;
  if (type === "paragraph" || type === "heading" || type === "text" || type === "hard_break") {
    const out: LumaInline[] = [];
    inlines(type === "paragraph" || type === "heading" ? node.content : [node], depth + 1, walk, out);
    push(walk, type === "heading" ? "h" : "p", out);
  } else if (type === "bullet_list" || type === "ordered_list") {
    const extra: { ordered?: true } = type === "ordered_list" ? { ordered: true } : {};
    for (const item of Array.isArray(node.content) ? node.content : []) {
      if (walk.blocks.length >= LUMA_LIMITS.blocks || walk.chars >= LUMA_LIMITS.chars) return;
      const out: LumaInline[] = [];
      inlines(isObject(item) ? item.content : undefined, depth + 2, walk, out);
      push(walk, "li", out, extra);
    }
  } else if (Array.isArray(node.content)) {
    for (const child of node.content) blocks(child, depth + 1, walk);
  }
}

/** The description's paragraphs, headings and list items, from Luma's ProseMirror document. */
export function parseDescription(doc: unknown): LumaBlock[] {
  const walk: Walk = { blocks: [], chars: 0, nodes: 0 };
  blocks(doc, 0, walk);
  return walk.blocks;
}

const DEPOSIT_PAGE = /\/event\/(0x[0-9a-f]{40})(?![0-9a-z])/gi;

/** The wording of the line organisers paste: "To register, send the refundable deposit here: <link>". */
const DEPOSIT_WORDING = /refundable deposit|deposit here/i;

/** Every string under a node (its text and its links' hrefs), bounded by the walk's count. */
function strings(node: unknown, budget: { left: number }, out: string[]) {
  const stack: unknown[] = [node];
  while (stack.length && budget.left-- > 0) {
    const n = stack.pop();
    if (typeof n === "string") out.push(n);
    else if (Array.isArray(n)) for (const child of n) stack.push(child);
    else if (isObject(n)) for (const value of Object.values(n)) stack.push(value);
  }
  return out;
}

const TEXT_BLOCKS = new Set(["paragraph", "heading"]);

/**
 * The deposit page (/event/<address>) the description vouches for, from the whole of Luma's document (not only the
 * part the page shows), in its text or its links. When it names a single deposit page, that one. When it names more
 * than one (for example a warning about a copycat page next to the real link), only the ones on a line worded like
 * the deposit line ("send the refundable deposit here"): a mere mention of another address vouches for nothing.
 * Lower-case addresses, at most LUMA_LIMITS.linked.
 */
export function linkedContracts(doc: unknown): string[] {
  const all = new Set<string>();
  const onDepositLine = new Set<string>();
  // the answer is at most LUMA_MAX_BYTES, so the walk is bounded; the count only guards against odd shapes
  const budget = { left: 200_000 };
  const stack: unknown[] = [doc];
  while (stack.length && budget.left-- > 0 && all.size < LUMA_LIMITS.linked) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (const child of node) stack.push(child);
    } else if (isObject(node)) {
      if (typeof node.type === "string" && TEXT_BLOCKS.has(node.type)) {
        const texts = strings(node, budget, []);
        const found = texts.flatMap((t) => [...t.matchAll(DEPOSIT_PAGE)].map((m) => m[1]!.toLowerCase()));
        const deposit = DEPOSIT_WORDING.test(strings(node.content, { left: 20_000 }, []).join(" "));
        for (const address of found) {
          all.add(address);
          if (deposit) onDepositLine.add(address);
        }
      } else {
        for (const value of Object.values(node)) stack.push(value);
      }
    } else if (typeof node === "string") {
      // text outside a paragraph or heading (an odd shape): still read
      for (const match of node.matchAll(DEPOSIT_PAGE)) all.add(match[1]!.toLowerCase());
    }
  }
  const chosen = all.size <= 1 ? all : onDepositLine;
  return [...chosen].slice(0, LUMA_LIMITS.linked);
}

/** The Luma page vouches for this deposit page: its description links to /event/<contract>. */
export const linksBack = (luma: Pick<LumaDetails, "linked">, contract: string): boolean =>
  luma.linked.includes(contract.toLowerCase());

function parseVenue(event: Record<string, unknown>): LumaVenue | null {
  if (event.location_type === "online")
    return { title: null, place: "Online", mapQuery: null, online: true, guestsOnly: false };
  const geo = isObject(event.geo_address_info) ? event.geo_address_info : null;
  if (!geo) return null;
  if (event.geo_address_visibility === "public") {
    const name = cleanLine(geo.address, 120);
    const full = cleanLine(geo.full_address, 200);
    const place = full ?? name ?? cleanLine(geo.city_state, 200);
    if (!place) return null;
    // the venue's name, unless the address already starts with it
    const norm = (t: string) =>
      t
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
    const title = name && full && !norm(full).startsWith(norm(name)) ? name : null;
    const named = title ? `${title}, ${place}` : place;
    const text = named.length <= 200 ? named : place;
    const c = isObject(event.coordinate) ? event.coordinate : null;
    const lat = typeof c?.latitude === "number" ? c.latitude : NaN;
    const lng = typeof c?.longitude === "number" ? c.longitude : NaN;
    const coordinates = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    // Maps searches the named place (a place card), coordinates only when there is no usable text
    return { title, place, mapQuery: text || (coordinates ? `${lat},${lng}` : null), online: false, guestsOnly: false };
  }
  // the exact address is for registered guests: only the area, never the coordinates Luma still sends
  const city = cleanLine(geo.city_state, 120) ?? cleanLine(geo.city, 120);
  const sub = cleanLine(geo.sublocality, 80);
  const place = [sub && (!city || !city.includes(sub)) ? sub : null, city].filter(Boolean).join(", ");
  return place ? { title: null, place, mapQuery: null, online: false, guestsOnly: true } : null;
}

/**
 * Luma's public JSON for one event, field by field: a missing or odd field is left out (null), never guessed. Throws
 * only when it is not an event at all. A private (or unlisted) event gives no details.
 */
export function parseLuma(json: unknown): LumaResult {
  if (!isObject(json) || json.kind !== "event" || !isObject(json.data) || !isObject(json.data.event))
    throw new Error("Not a Luma event.");
  const data = json.data;
  const event = data.event as Record<string, unknown>;
  // a private event: only the name and times (shown on its Luma page to anyone with the link), for the create form
  if (event.visibility !== "public")
    return {
      visibility: "private",
      basics: {
        name: cleanLine(event.name, 200),
        startAt: unix(event.start_at),
        endAt: unix(event.end_at),
        timezone: zone(event.timezone),
      },
    };
  const hosts: LumaHost[] = [];
  let moreHosts = 0;
  for (const host of Array.isArray(data.hosts) ? data.hosts.slice(0, 500) : []) {
    if (!isObject(host)) continue;
    const name = cleanLine(host.name, 80) ?? cleanLine([host.first_name, host.last_name].filter(Boolean).join(" "), 80);
    if (!name) continue;
    // the first few as chips, the rest counted ("+4 more"), never dropped silently
    if (hosts.length < LUMA_LIMITS.hosts) hosts.push({ name, avatar: lumaImage(host.avatar_url) });
    else moreHosts++;
  }
  return {
    visibility: "public",
    details: {
      name: cleanLine(event.name, 200),
      startAt: unix(event.start_at),
      endAt: unix(event.end_at),
      timezone: zone(event.timezone),
      cover: lumaImage(event.cover_url),
      social: lumaImage(event.social_image_url),
      description: parseDescription(data.description_mirror),
      hosts,
      moreHosts,
      venue: parseVenue(event),
      linked: linkedContracts(data.description_mirror),
    },
  };
}

/** The description as plain text (its length decides "Read more"). */
export function blocksText(blocks: LumaBlock[]): string {
  return blocks.map((b) => b.content.map((r) => r.text).join("")).join("\n");
}

/** The organiser's own "send the deposit here" line: guests are already on that page, so it is never shown back. */
const DEPOSIT_LINE = /refundable deposit here|deposit link into the registration|\/event\/0x[0-9a-f]{40}/i;

/** A paragraph cut at its last full sentence before `max` characters, or at a word with "…" when it has none. */
function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max + 1);
  const end = Math.max(...[". ", "! ", "? ", ".\n", "!\n", "?\n"].map((stop) => head.lastIndexOf(stop)));
  if (end >= max / 3) return head.slice(0, end + 1);
  const space = head.search(/\s\S*$/);
  return `${head.slice(0, space > 0 ? space : max).trimEnd()}…`;
}

/**
 * The description's opening: its first paragraph, cut at a full sentence when it runs past `max` characters. Luma
 * descriptions are long, so the event page shows only how the event is introduced; the rest stays on Luma. Headings,
 * lists and the organiser's "send the deposit here" line are skipped.
 */
export function openingBlocks(blocks: LumaBlock[], max = 360): LumaBlock[] {
  const lines = (b: LumaBlock) => b.content.map((r) => r.text).join("");
  const first =
    blocks.find((b) => b.kind === "p" && lines(b).trim() && !DEPOSIT_LINE.test(blocksHrefs(b))) ??
    blocks.find((b) => lines(b).trim() && !DEPOSIT_LINE.test(blocksHrefs(b)));
  if (!first) return [];
  const text = lines(first);
  const cut = cutText(text, max);
  if (cut === text) return [{ ...first, kind: "p" }];
  const content: LumaInline[] = [];
  let left = cut.endsWith("…") ? cut.length - 1 : cut.length;
  for (const run of first.content) {
    if (left <= 0) break;
    content.push(run.text.length <= left ? run : { ...run, text: run.text.slice(0, left) });
    left -= run.text.length;
  }
  if (cut.endsWith("…")) {
    const last = content[content.length - 1]!;
    content[content.length - 1] = { ...last, text: `${last.text.trimEnd()}…` };
  }
  return [{ kind: "p", content }];
}

/** A block's text with its links, so the deposit line is found whether it is written out or linked. */
function blocksHrefs(block: LumaBlock): string {
  return block.content.map((r) => `${r.text} ${r.href ?? ""}`).join("");
}

/** The opening paragraph of a plain-text description, the same way as `openingBlocks`. */
export function openingText(text: string, max = 360): string {
  const first = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !DEPOSIT_LINE.test(p));
  return first ? cutText(first, max) : "";
}

/**
 * The first `max` characters of the description, cut at the last space before it and marked with "…", or the
 * whole description when it is short enough.
 */
export function cutBlocks(blocks: LumaBlock[], max = 240): { blocks: LumaBlock[]; cut: boolean } {
  if (blocksText(blocks).length <= max) return { blocks, cut: false };
  const out: LumaBlock[] = [];
  let left = max;
  for (const block of blocks) {
    const content: LumaInline[] = [];
    for (const run of block.content) {
      if (run.text.length <= left) {
        content.push(run);
        left -= run.text.length;
        continue;
      }
      const space = run.text.slice(0, left + 1).search(/\s\S*$/);
      const text = run.text.slice(0, space > 0 ? space : left).trimEnd();
      if (text) content.push({ ...run, text });
      left = 0;
      break;
    }
    if (content.length) out.push({ ...block, content });
    if (left <= 0) break;
    left--; // the line between blocks
  }
  const last = out[out.length - 1]?.content;
  if (last?.length) last[last.length - 1] = { ...last[last.length - 1]!, text: `${last[last.length - 1]!.text}…` };
  return { blocks: out, cut: true };
}

const str = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const proxied = (v: unknown) => {
  const s = str(v, 4096);
  return s && s.startsWith(IMAGE_PROXY) ? s : null;
};

/** The site's /api/luma answer, checked again in the browser: anything unexpected is dropped. */
export function readLumaResult(data: unknown): LumaResult {
  if (!isObject(data)) return { visibility: "private" };
  if (data.visibility !== "public" || !isObject(data.details)) {
    const b = data.visibility === "private" && isObject(data.basics) ? data.basics : null;
    return b
      ? {
          visibility: "private",
          basics: {
            name: cleanLine(b.name, 200),
            startAt: num(b.startAt),
            endAt: num(b.endAt),
            timezone: zone(b.timezone),
          },
        }
      : { visibility: "private" };
  }
  const d = data.details;
  const description: LumaBlock[] = [];
  for (const b of Array.isArray(d.description) ? d.description.slice(0, LUMA_LIMITS.blocks) : []) {
    if (!isObject(b) || (b.kind !== "p" && b.kind !== "h" && b.kind !== "li") || !Array.isArray(b.content)) continue;
    const content: LumaInline[] = [];
    for (const r of b.content.slice(0, 500)) {
      const text = isObject(r) ? str(r.text, LUMA_LIMITS.chars) : null;
      if (!text || !isObject(r)) continue;
      const run: LumaInline = { text };
      const href = safeHref(r.href);
      if (href) run.href = href;
      if (r.bold === true) run.bold = true;
      if (r.italic === true) run.italic = true;
      content.push(run);
    }
    if (content.length)
      description.push({ kind: b.kind, content, ...(b.kind === "li" && b.ordered === true ? { ordered: true } : {}) });
  }
  const hosts: LumaHost[] = [];
  let moreHosts = typeof d.moreHosts === "number" && Number.isInteger(d.moreHosts) && d.moreHosts > 0 ? d.moreHosts : 0;
  for (const h of Array.isArray(d.hosts) ? d.hosts.slice(0, 500) : []) {
    const name = isObject(h) ? cleanLine(h.name, 80) : null;
    if (!name || !isObject(h)) continue;
    if (hosts.length < LUMA_LIMITS.hosts) hosts.push({ name, avatar: proxied(h.avatar) });
    else moreHosts++;
  }
  moreHosts = Math.min(moreHosts, 500);
  const v = isObject(d.venue) ? d.venue : null;
  const place = v ? cleanLine(v.place, 200) : null;
  const venue: LumaVenue | null =
    v && place
      ? {
          title: v.online !== true && v.guestsOnly !== true ? cleanLine(v.title, 120) : null,
          place,
          online: v.online === true,
          guestsOnly: v.guestsOnly === true,
          // a map only for an address Luma shows to everyone
          mapQuery: v.online !== true && v.guestsOnly !== true ? cleanLine(v.mapQuery, 200) : null,
        }
      : null;
  return {
    visibility: "public",
    details: {
      name: cleanLine(d.name, 200),
      startAt: num(d.startAt),
      endAt: num(d.endAt),
      timezone: zone(d.timezone),
      cover: proxied(d.cover),
      social: proxied(d.social),
      description,
      hosts,
      moreHosts,
      venue,
      linked: Array.isArray(d.linked)
        ? d.linked
            .filter((a): a is string => typeof a === "string" && /^0x[0-9a-f]{40}$/.test(a))
            .slice(0, LUMA_LIMITS.linked)
        : [],
    },
  };
}

/** A Luma event page link the details can be read for. */
export const isLumaEventUrl = (url: string | null | undefined): url is string => !!url && LUMA_URL.test(url);

/**
 * How long the browser waits for /api/luma. The server's own cap covers only Luma; this one also covers a cold
 * start and a slow phone network, and the details load under the deposit card, so a late answer is still shown.
 */
export const LUMA_CLIENT_TIMEOUT_MS = 15_000;

export async function fetchLumaDetails(
  url: string,
  fetcher: typeof globalThis.fetch = globalThis.fetch,
  signal?: AbortSignal,
): Promise<LumaResult> {
  const timeout = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(LUMA_CLIENT_TIMEOUT_MS) : undefined;
  const signals = [signal, timeout].filter((s): s is AbortSignal => !!s);
  const response = await fetcher(`/api/luma?url=${encodeURIComponent(url)}`, {
    signal: signals.length > 1 && "any" in AbortSignal ? AbortSignal.any(signals) : signals[0],
  });
  if (!response.ok) throw new Error("Luma details unavailable.");
  return readLumaResult(await response.json());
}
