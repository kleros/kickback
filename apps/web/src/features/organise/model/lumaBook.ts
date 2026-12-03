import { cleanName, detectColumns, normAddress, parseCsv } from "@kickback/core";

/**
 * Names and request statuses from Luma exports, kept in this browser only
 * (localStorage, per event and per organiser wallet), shown only while the organiser's wallet is connected. A wallet
 * that later becomes the organiser of the same event (a handover) starts with nothing and loads its own export. Never sent anywhere: guest names and emails stay on the organiser's device.
 * Nothing is kept for good: a value read more than {@link LUMA_KEEP_DAYS} days after it was last saved is dropped.
 */
export interface LumaPerson {
  name: string;
  email: string;
  /** The request's status on Luma in the latest export that had it. */
  luma?: "approved" | "pending" | "declined";
}

export type LumaBook = Record<string, LumaPerson>;

type OwnedKind = "names" | "export" | "checkin" | "ticks";

/** Names, exports and ticks belong to the organiser wallet that loaded them. */
const ownedKey = (contract: string, kind: OwnedKind, owner: string) =>
  `kb:luma:${kind}:${contract.toLowerCase()}:${owner.toLowerCase()}`;
/** Where data was kept before it was kept per wallet (per event only). */
const legacyKey = (contract: string, kind: OwnedKind) => `kb:luma:${kind}:${contract.toLowerCase()}`;

/**
 * The key for the organiser's data; data saved under the older per-event key moves to this wallet on first read (the
 * connected wallet is the event's organiser, so it is almost always the wallet that loaded it).
 */
function key(contract: string, kind: OwnedKind, owner: string): string {
  const k = ownedKey(contract, kind, owner);
  try {
    const ls = window.localStorage;
    if (ls.getItem(k) === null) {
      const old = ls.getItem(legacyKey(contract, kind));
      if (old !== null) {
        ls.setItem(k, old);
        ls.removeItem(legacyKey(contract, kind));
      }
    }
  } catch {
    // storage blocked: nothing to move
  }
  return k;
}

/** Guest data is kept this long after it was last saved in this browser, then dropped when next read. */
/** Longer than the longest settlement window (90 days after the end) plus a month: nothing is dropped mid-event. */
export const LUMA_KEEP_DAYS = 150;
const KEEP_MS = LUMA_KEEP_DAYS * 24 * 60 * 60 * 1000;

/** What is kept: the value and when it was saved (Date.now()). */
interface Kept<T> {
  savedAt: number;
  value: T;
}
const isKept = (v: unknown): v is Kept<unknown> =>
  !!v && typeof v === "object" && typeof (v as Kept<unknown>).savedAt === "number" && "value" in v;

function read<T>(k: string): T | null {
  try {
    const raw = window.localStorage.getItem(k);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const now = Date.now();
    if (isKept(parsed)) {
      // too old (or dated far ahead by a wrong clock): dropped
      if (now - parsed.savedAt > KEEP_MS || parsed.savedAt - now > KEEP_MS) {
        remove(k);
        return null;
      }
      return parsed.value as T;
    }
    // kept before it had a date: dated from its own load time when it has one, otherwise from now
    const at = (parsed as { at?: unknown } | null)?.at;
    const savedAt = typeof at === "number" && at <= now ? at : now;
    if (now - savedAt > KEEP_MS) {
      remove(k);
      return null;
    }
    try {
      window.localStorage.setItem(k, JSON.stringify({ savedAt, value: parsed } satisfies Kept<unknown>));
    } catch {
      // storage full: it is read as it is, and dated next time
    }
    return parsed as T;
  } catch {
    return null;
  }
}

function remove(k: string) {
  try {
    window.localStorage.removeItem(k);
  } catch {
    // storage blocked: nothing was kept
  }
}

/** The keys whose last save failed (storage full or blocked). */
const unsaved = new Set<string>();

/** Whether something the organiser loaded for this event could not be kept in this browser (storage full or blocked). */
export const lumaUnsaved = (contract: string): boolean =>
  [...unsaved].some((k) => k.includes(`:${contract.toLowerCase()}`));

function markUnsaved(k: string, failed: boolean) {
  if (failed === unsaved.has(k)) return;
  if (failed) unsaved.add(k);
  else unsaved.delete(k);
  window.dispatchEvent(new Event("kb-luma-unsaved"));
}

/** Saves a value with the time it was saved; false when this browser would not keep it (storage full or blocked). */
function write(k: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(k, JSON.stringify({ savedAt: Date.now(), value } satisfies Kept<unknown>));
    markUnsaved(k, false);
    return true;
  } catch {
    // storage full or blocked: an older copy is not left to look current, and the organiser is told
    remove(k);
    markUnsaved(k, true);
    return false;
  }
}

/** Removes a saved value: nothing is kept, so nothing failed to be kept either. */
function forget(k: string) {
  remove(k);
  markUnsaved(k, false);
}

/**
 * Only the columns of a Luma export that this site reads (name, email, ticket, Luma status, check-in time and
 * wallet): phone numbers, answers to questions, ticket links and the rest are not kept. Read back, it gives the same
 * rows as the whole export. With no wallet column, any column holding an address is kept too (the check-in list
 * falls back to it).
 */
export function slimLumaCsv(text: string): string {
  const rows = parseCsv(text);
  const cols = detectColumns(rows[0] ? Object.keys(rows[0]) : []);
  const used = new Set(
    [cols.name, cols.email, cols.ticket, cols.approval, cols.checkedIn, cols.wallet].filter(
      (h): h is string => h !== undefined,
    ),
  );
  if (!cols.wallet) for (const r of rows) for (const [h, v] of Object.entries(r)) if (normAddress(v)) used.add(h);
  // in the export's own order; a short row stays short (its missing cells do not become empty ones)
  const keep = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((h) => used.has(h));
  const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const line = (cells: string[]) => (cells.length ? cells.map(cell).join(",") : cell(""));
  // every row stays a row, even one with no kept cell (an empty quoted cell is not an empty line)
  return [line(keep), ...rows.map((r) => line(keep.filter((h) => h in r).map((h) => r[h]!)))].join("\n") + "\n";
}

/** The saved names, cleaned of invisible characters (an export saved before they were removed reads clean too). */
export const readNames = (contract: string, owner: string): LumaBook =>
  Object.fromEntries(
    Object.entries(read<LumaBook>(key(contract, "names", owner)) ?? {}).map(([k, p]) => [
      k,
      { ...p, name: cleanName(p.name), email: cleanName(p.email) },
    ]),
  );

/** Adds the rows that carry a wallet and a name; later exports win. */
export function addNames(
  contract: string,
  owner: string,
  rows: readonly { wallet: string | null; name: string; email: string; luma?: LumaPerson["luma"] }[],
): LumaBook {
  const book = { ...readNames(contract, owner) };
  const approved = new Set(rows.filter((r) => r.wallet && r.luma === "approved").map((r) => r.wallet!.toLowerCase()));
  for (const r of rows)
    if (r.wallet && r.name) {
      const k = r.wallet.toLowerCase();
      // one approved request on a wallet is enough: a duplicate pending row does not hide it
      const luma = approved.has(k) ? "approved" : r.luma;
      if (approved.has(k) && r.luma !== "approved" && book[k]?.luma === "approved") continue;
      book[k] = { name: r.name, email: r.email, ...(luma ? { luma } : {}) };
    }
  write(key(contract, "names", owner), book);
  return book;
}

/**
 * The last Luma export loaded for this event, so the match list comes back after a reload. Only the columns this
 * site reads are kept ({@link slimLumaCsv}), never the whole export.
 */
export interface SavedExport {
  name: string;
  text: string;
  /** Date.now() when it was loaded. */
  at: number;
}

export const readExport = (contract: string, owner: string): SavedExport | null =>
  read<SavedExport>(key(contract, "export", owner));

/** Saves the export (the columns this site reads); false when this browser would not keep it. */
export function writeExport(contract: string, owner: string, file: SavedExport): boolean {
  return writeCsv(key(contract, "export", owner), file);
}

function writeCsv(k: string, file: { text: string }): boolean {
  let text: string;
  try {
    text = slimLumaCsv(file.text);
  } catch {
    // not a CSV this site can read: nothing is kept
    forget(k);
    return false;
  }
  return write(k, { ...file, text });
}

/** The last Luma check-in export loaded on the Attendance tab, and the organiser's ticks on it. */
export interface SavedCheckin {
  name: string;
  text: string;
  /** Date.now() when it was loaded. */
  at: number;
  /** The wallets ticked as came (lower case), once the organiser changed a tick. */
  picked?: string[];
}

export const readCheckin = (contract: string, owner: string): SavedCheckin | null =>
  read<SavedCheckin>(key(contract, "checkin", owner));

/** Saves the check-in export (the columns this site reads); false when this browser would not keep it. */
export function writeCheckin(contract: string, owner: string, value: SavedCheckin): boolean {
  return writeCsv(key(contract, "checkin", owner), value);
}

/**
 * The organiser's ticks on the Attendance tab (lower-case wallets), kept on their own: ticks made by hand with no
 * export loaded are remembered too, and never look like a loaded file.
 */
export const readTicks = (contract: string, owner: string): string[] | null => {
  const t = read<unknown>(key(contract, "ticks", owner));
  return Array.isArray(t) ? t.filter((w): w is string => typeof w === "string") : null;
};

export function writeTicks(contract: string, owner: string, ticks: readonly string[] | null): boolean {
  if (ticks) return write(key(contract, "ticks", owner), ticks);
  forget(key(contract, "ticks", owner));
  return true;
}

/**
 * Forgets the saved check-in export and its ticks. The names it added stay only while a Guests-tab export is
 * loaded (that export names them too); with none, they go with it, so no name is left that nothing explains.
 */
export function forgetCheckin(contract: string, owner: string) {
  forget(key(contract, "checkin", owner));
  forget(key(contract, "ticks", owner));
  if (readExport(contract, owner) === null) forget(key(contract, "names", owner));
  window.dispatchEvent(new Event("kb-luma"));
}

/** Forgets the guests' names only (the exports, ticks and door checks stay). */
export function forgetNames(contract: string, owner: string) {
  forget(key(contract, "names", owner));
  window.dispatchEvent(new Event("kb-luma"));
}

/** Forgets the saved exports and the names they gave; the door checks stay, so nobody is approved twice. */
export function forgetLuma(contract: string, owner: string) {
  for (const kind of ["export", "checkin", "ticks", "names"] as const) forget(key(contract, kind, owner));
  window.dispatchEvent(new Event("kb-luma"));
}
