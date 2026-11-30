/**
 * The guest search shared by the Guests and Attendance tabs (and the Luma requests): by name or email without
 * accents, and by wallet.
 */

/** Names and emails match without their accents ("diaz" finds "Díaz") or invisible characters. */
export const fold = (t: string) =>
  t
    .normalize("NFD")
    // invisible characters (zero-width, direction marks, joiners) never stop a match with what is shown
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/ø/g, "o")
    .replace(/ł/g, "l")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/đ/g, "d")
    // a phone or Mac types curly apostrophes and quotes (smart punctuation): they match the straight ones
    .replace(/[‘’‚‛′ʼʻ＇`´]/g, "'")
    .replace(/[“”„‟″«»＂]/g, '"');

export interface SearchPerson {
  name?: string | null;
  email?: string | null;
}

/**
 * A matcher for `search`: true for every guest when the search is empty. A wallet match needs 0x and at least one
 * more hex character, or 4 hex characters on their own: a name such as "CC" must not match every wallet with "cc".
 */
export function guestMatcher(search: string): (wallet: string | null | undefined, person?: SearchPerson) => boolean {
  const q = search.trim().toLowerCase();
  if (!q) return () => true;
  const fq = fold(search.trim());
  const hex = q.startsWith("0x") ? q.slice(2) : q;
  const walletQuery = /^[0-9a-f]+$/.test(hex) && (q.startsWith("0x") ? hex.length >= 1 : hex.length >= 4);
  return (wallet, person) => {
    const w = wallet?.toLowerCase() ?? "";
    return (
      (!!w && walletQuery && (q.startsWith("0x") ? w.startsWith(q) : w.slice(2).includes(hex))) ||
      !!(person?.name && fold(person.name).includes(fq)) ||
      !!(person?.email && fold(person.email).includes(fq))
    );
  };
}
