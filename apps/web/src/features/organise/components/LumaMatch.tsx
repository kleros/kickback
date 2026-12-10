"use client";

import { useEffect, useMemo, useState } from "react";

import { Button } from "react-aria-components";

import { CopyTextButton } from "@/components/ui/CopyButton";
import { Disclosure } from "@/components/ui/Disclosure";

import { CSV_ERROR, ErrorLine, FilePick, UnsavedLine } from "./parts";
import { useLumaUnsaved } from "../hooks/useLumaBook";
import { guestMatcher } from "../model/guestSearch";
import { forgetLuma, forgetNames, readExport, writeExport } from "../model/lumaBook";
import { hasWalletColumn, matchLuma, type LumaMatchRow } from "../model/lumaMatch";
import { shortHex, when } from "../model/view";

/** An export up to this many requests shows its rows open; a longer one starts closed. */
const LUMA_ROWS_OPEN = 10;

const MATCH_TEXT = {
  deposit: "Deposit found",
  "turned-away": "Turned away · refunded",
  refunded: "Deposit refunded",
  none: "No deposit",
  "no-wallet": "No wallet",
} as const;
const MATCH_TONE = { deposit: "ok", "turned-away": "end", refunded: "end", none: "err", "no-wallet": "end" } as const;

/** Luma registrations next to the deposits: who to approve on Luma, by verified wallet. */
export function LumaMatch({
  contract,
  owner,
  booked,
  statuses,
  closed,
  onRows,
  ended = false,
  beforeEnd = false,
  canTurnAway = false,
  hasNames = false,
  search = "",
  unchecked = false,
}: {
  /** The event: the last export loaded for it is kept in this browser. */
  contract?: string;
  /** The organiser wallet whose saved export is shown (undefined: nothing saved is read). */
  owner?: string;
  booked: readonly string[];
  /** Every guest who deposited, by lower-case wallet, with their status (1 deposited, 2 turned away, 3 refunded). */
  statuses?: ReadonlyMap<string, number>;
  /** Why the deposits were refunded, when they were: the event was cancelled or its deadline missed. */
  closed?: "cancelled" | "missed";
  /** The event is over: the export only adds names to the guest list and the record, nothing is left to approve. */
  ended?: boolean;
  /** The event's end has not come yet (a cancelled event's Luma registrations still work then). */
  beforeEnd?: boolean;
  /** Guests can still be turned away (before the start): a deposit with no Luma request can be refunded. */
  canTurnAway?: boolean;
  /** Names are kept for this event in this browser (from this export, or from the Attendance tab's check-in list). */
  hasNames?: boolean;
  /** The Guests tab's search: the Luma requests are filtered by it too (name, email or wallet). */
  search?: string;
  /** Called with the parsed rows, so names can be shown next to wallets on this device. */
  onRows?: (rows: readonly LumaMatchRow[]) => void;
  /** The latest read of the deposits failed: a request shown with no deposit may have deposited since. */
  unchecked?: boolean;
}) {
  const [csv, setCsv] = useState<{ name: string; text: string; at?: number } | null>(null);
  // the export loaded last time (raw text only: the matches are worked out again against today's deposits)
  useEffect(() => {
    if (!contract || !owner) {
      setCsv(null);
      return;
    }
    const load = () => setCsv(readExport(contract, owner));
    load();
    window.addEventListener("storage", load);
    window.addEventListener("kb-luma", load);
    return () => {
      window.removeEventListener("storage", load);
      window.removeEventListener("kb-luma", load);
    };
  }, [contract, owner]);
  const [err, setErr] = useState<{ text: string; at: number } | null>(null);
  // the export (or its names) could not be kept in this browser: it is gone after a reload
  const unsaved = useLumaUnsaved(contract);
  const rows = useMemo(() => (csv ? matchLuma(csv.text, booked, statuses) : null), [csv, booked, statuses]);
  // without the verified wallet column nothing can be matched: never tell the organiser to decline everyone
  const noWalletCol = csv ? !hasWalletColumn(csv.text) : false;
  const found = rows?.filter((r) => r.match === "deposit" && !r.dupOf) ?? [];
  // each request's Luma status comes straight from the export: nothing is marked by hand
  const lumaNow = (r: LumaMatchRow) => r.luma;
  const toApprove = found.filter((r) => lumaNow(r) === "pending");
  // no deposit at all (a turned-away guest has its own line: it can never deposit, so it is never asked to)
  const noDeposit = (r: LumaMatchRow) => r.match === "none" || r.match === "no-wallet" || r.match === "refunded";
  // the deposits could not be read again: a request with no deposit yet is not checked, so none is to be declined
  const unsure = unchecked && !ended;
  const notChecked = (r: LumaMatchRow) => unsure && r.match === "none" && !r.dupOf;
  const toDecline = rows?.filter((r) => noDeposit(r) && !notChecked(r) && lumaNow(r) === "pending") ?? [];
  // approved on Luma, but no deposit (no wallet, or never deposited): their Luma registration still works
  const wronglyIn = rows?.filter((r) => noDeposit(r) && !notChecked(r) && lumaNow(r) === "approved") ?? [];
  // turned away and refunded, with a request still open on Luma: decline it there
  const awayOpen = rows?.filter((r) => r.match === "turned-away" && !r.dupOf && r.luma !== "declined") ?? [];
  // deposited, but declined on Luma: they cannot get in, and once the event starts they can no longer be refunded
  const declinedPaid = found.filter((r) => lumaNow(r) === "declined");
  // after the event: everyone who deposited, also those since refunded or turned away
  const had = rows?.filter((r) => r.match !== "none" && r.match !== "no-wallet" && !r.dupOf) ?? [];
  const hadAway = had.filter((r) => r.match === "turned-away").length;
  const hadBack = had.filter((r) => r.match === "refunded").length;
  // a second request on one wallet that is still open on Luma: decline it, so one deposit has one registration
  const dups = rows?.filter((r) => r.dupOf && r.luma !== "declined") ?? [];
  const mails = (list: readonly LumaMatchRow[]) => list.map((r) => r.email).filter(Boolean);
  const count = (k: number) => `${k} ${k === 1 ? "email" : "emails"}`;
  const approveMails = mails(toApprove);
  const declineMails = mails(toDecline);
  const wrongMails = mails([...new Set([...wronglyIn, ...awayOpen, ...dups])]);
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
  // a cancelled event before its end: every request still open on Luma (duplicates and turned-away ones too)
  const openMails = mails(rows?.filter((r) => lumaNow(r) !== "declined") ?? []);
  const cancelledEarly = closed === "cancelled" && beforeEnd;
  // the other way round: deposits whose wallet has no request in this export (Luma is the only place to register)
  const inExport = new Set((rows ?? []).flatMap((r) => (r.wallet ? [r.wallet.toLowerCase()] : [])));
  const notOnLuma = rows && !noWalletCol ? booked.filter((w) => !inExport.has(w.toLowerCase())) : [];
  const SHOWN = 5;
  const notOnLumaList =
    notOnLuma
      .slice(0, SHOWN)
      .map((w) => shortHex(w))
      .join(", ") + (notOnLuma.length > SHOWN ? ` and ${notOnLuma.length - SHOWN} more` : "");
  // the requests that still need something done on Luma; everything else waits in the full list
  const needsAction = (r: LumaMatchRow) =>
    cancelledEarly
      ? lumaNow(r) !== "declined"
      : !ended &&
        (toApprove.includes(r) ||
          toDecline.includes(r) ||
          dups.includes(r) ||
          awayOpen.includes(r) ||
          wronglyIn.includes(r) ||
          declinedPaid.includes(r));
  const matches = guestMatcher(search);
  const searching = !!search.trim();
  const shownRows = rows?.filter((r) => matches(r.wallet, r)) ?? [];
  const actionRows = shownRows.filter(needsAction);
  const hadNote = [
    hadAway > 0 && `${hadAway} turned away and refunded`,
    hadBack > 0 &&
      `${hadBack} refunded${closed === "cancelled" ? " after the cancellation" : closed === "missed" ? " after the deadline was missed" : ""}`,
  ].filter(Boolean);
  const lumaRow = (r: LumaMatchRow, i: number, testId: string) => (
    <div key={`${r.wallet ?? "none"}-${i}`} className="og-row" data-testid={testId} data-match={r.match}>
      <div className="og-row-main">
        <span className="og-cell-lname" title={r.email}>
          <bdi>{r.name}</bdi>
        </span>
        <span
          className="og-mono og-cell-hide og-cell-lwallet"
          title={r.wallet ?? undefined}
          data-empty={r.wallet ? undefined : ""}
        >
          {r.wallet ? shortHex(r.wallet) : "—"}
        </span>
        <span className="og-cell-luma" data-luma={lumaNow(r)}>
          <span className="og-only-phone">Luma: </span>
          {r.luma === "pending" ? "Pending" : r.luma === "approved" ? "Approved" : "Declined"}
        </span>
        <span className="og-cell-status">
          <span
            className="og-dot"
            // once the event is over nothing is left to fix: no red or amber dot for a row without a deposit
            data-tone={
              closed && r.match === "deposit"
                ? "warn"
                : ended && (r.dupOf || r.match === "none")
                  ? "end"
                  : r.dupOf || notChecked(r) || (!ended && declinedPaid.includes(r))
                    ? "warn"
                    : MATCH_TONE[r.match]
            }
            aria-hidden
          />
          <span>
            {r.dupOf
              ? r.luma === "declined" || ended
                ? `Same wallet as ${r.dupOf}`
                : `Same wallet as ${r.dupOf}: decline this one`
              : closed && r.match === "deposit"
                ? "Can withdraw deposit"
                : ended && r.match === "deposit"
                  ? "Had a deposit"
                  : notChecked(r)
                    ? "Could not check"
                    : declinedPaid.includes(r)
                      ? "Deposit, but declined on Luma"
                      : MATCH_TEXT[r.match]}
          </span>
        </span>
      </div>
    </div>
  );
  const thead = (
    <div className="og-thead" role="row">
      <span>Name</span>
      <span>Wallet</span>
      <span>Luma</span>
      <span>Deposit</span>
    </div>
  );
  return (
    <section className="flex flex-col gap-3" data-testid="luma-match">
      <div className="flex flex-col gap-1">
        <h2 className="og-h2">{ended ? "Load the Luma guest export" : "Match all Luma requests"}</h2>
        <p className="og-lede">
          {ended
            ? "On Luma, open Guests and export the list (CSV), then choose it here. It adds each guest's name to the guest list and to the record you download. Names and emails stay in this browser only; nothing from the export goes on the blockchain."
            : "On Luma, open Guests and export the list (CSV), then choose it here. Each request is matched by the wallet Luma verified, so you see at once who has a deposit and can copy their emails. Names and emails stay in this browser only; nothing from the export goes on the blockchain."}
        </p>
        {!ended && (
          <p className="og-note" data-testid="luma-tip">
            Tip: when new deposits come in, export from Luma again and load it here. Then copy the emails to approve.
          </p>
        )}
      </div>
      <FilePick
        label="Luma guest export"
        hint="The CSV from Luma's Guests tab"
        file={csv && rows ? { name: csv.name, rows: rows.length } : null}
        onFile={(name, text) => {
          let parsed: readonly LumaMatchRow[];
          try {
            parsed = matchLuma(text, booked, statuses);
          } catch {
            setCsv(null);
            setErr({ text: CSV_ERROR, at: Date.now() });
            return;
          }
          setErr(null);
          const at = Date.now();
          setCsv({ name, text, at });
          if (contract && owner) writeExport(contract, owner, { name, text, at });
          if (hasWalletColumn(text)) onRows?.(parsed);
        }}
        testId="luma-csv"
      />
      <ErrorLine error={err} />
      <UnsavedLine show={unsaved && !!contract && !!owner} />
      {csv && rows && (
        <p className="og-note" data-testid="luma-loaded">
          {csv.at ? `Loaded ${when(Math.floor(csv.at / 1000))}. ` : ""}Luma statuses are from that export; export again
          for the latest.{" "}
          {contract && owner && (
            <Button
              className="kb-link kb-tap"
              onPress={() => {
                forgetLuma(contract, owner);
                setCsv(null);
              }}
            >
              Forget this export
            </Button>
          )}
        </p>
      )}
      {!csv && hasNames && contract && owner && (
        <p className="og-note" data-testid="luma-names-from-checkin">
          Names on this list came from the check-in list loaded on the Attendance tab. They stay in this browser only.{" "}
          <Button className="kb-link kb-tap" onPress={() => forgetNames(contract, owner)}>
            Forget these names
          </Button>
        </p>
      )}
      {rows && noWalletCol && (
        <p className="og-err" role="alert" data-testid="luma-no-wallet">
          This export has no Ethereum wallet column. In the Luma event’s Registration settings, set “ETH Address” to
          Required, then export the guest list again.
        </p>
      )}
      {rows && !noWalletCol && unsure && (
        <p className="og-err" role="alert" data-testid="luma-unchecked">
          Could not check the latest deposits. Do not decline anyone yet. Try again in a minute.
        </p>
      )}
      {rows && !noWalletCol && (
        <div className="flex flex-col gap-3 border-t border-[var(--kb-hair)] pt-3">
          {ended ? (
            <>
              <p className="og-lede" data-testid="luma-summary">
                {`${had.length} of ${rows.length} ${plural(rows.length, "request", "requests")} had a deposit${hadNote.length ? ` (${hadNote.join(", ")})` : ""}. ${
                  cancelledEarly
                    ? "You cancelled the event: cancel it on Luma too (or decline every approved and pending request), so guests are told."
                    : closed === "cancelled"
                      ? "You cancelled the event after it ended: nothing to approve or decline on Luma."
                      : "The event is over: nothing to approve or decline on Luma."
                }`}
              </p>
              {cancelledEarly && openMails.length > 0 && (
                <>
                  <div className="og-actions">
                    <CopyTextButton
                      value={openMails.join(", ")}
                    >{`Copy ${count(openMails.length)} still registered on Luma`}</CopyTextButton>
                  </div>
                  <p className="og-note">On Luma, search each email under Guests.</p>
                </>
              )}
            </>
          ) : (
            <>
              <p className="og-lede" data-testid="luma-summary">
                {`${found.length} of ${rows.length} ${plural(rows.length, "request", "requests")} ${plural(found.length, "has", "have")} a deposit`}
                {toApprove.length > 0
                  ? `; ${toApprove.length} still ${plural(toApprove.length, "needs", "need")} approval on Luma.`
                  : "."}{" "}
                {toDecline.length > 0 &&
                  `${toDecline.length} pending ${plural(toDecline.length, "request has", "requests have")} no deposit: decline ${plural(toDecline.length, "it", "them")}, or ask the ${plural(toDecline.length, "guest", "guests")} to deposit first. `}
                {dups.length > 0 &&
                  `${dups.length} ${plural(dups.length, "request shares", "requests share")} a wallet with another request: decline ${plural(dups.length, "it", "them")} on Luma. `}
                {awayOpen.length > 0 &&
                  `${awayOpen.length} turned-away ${plural(awayOpen.length, "guest still has a request", "guests still have requests")} on Luma: decline ${plural(awayOpen.length, "it", "them")}. `}
                {declinedPaid.length > 0 &&
                  `${declinedPaid.length} declined ${plural(declinedPaid.length, "request has", "requests have")} a deposit: ${
                    canTurnAway
                      ? `approve ${plural(declinedPaid.length, "it", "them")} on Luma, or turn ${plural(declinedPaid.length, "the guest", "them")} away in All deposits below for a full refund before the start.`
                      : `approve ${plural(declinedPaid.length, "it", "them")} on Luma. If they come anyway, add them to the attendance list after the event, so they get their deposit back.`
                  } `}
                {wronglyIn.length > 0 &&
                  `${wronglyIn.length} approved ${plural(wronglyIn.length, "request has", "requests have")} no deposit (no wallet or never deposited): decline ${plural(wronglyIn.length, "it", "them")} on Luma.`}
              </p>
              {notOnLuma.length > 0 && (
                <p className="og-note" data-testid="luma-unmatched">
                  {`${notOnLuma.length} ${plural(notOnLuma.length, "deposit has", "deposits have")} no Luma request in this export: ${notOnLumaList}. ${
                    canTurnAway
                      ? `If ${plural(notOnLuma.length, "this guest did", "these guests did")} not register on Luma, turn them away in All deposits below before the event starts.`
                      : "Guests can no longer be turned away, so check on Luma that they registered with another wallet."
                  }`}
                </p>
              )}
              {approveMails.length + declineMails.length + wrongMails.length > 0 && (
                <>
                  <div className="og-actions">
                    {approveMails.length > 0 && (
                      <CopyTextButton
                        value={approveMails.join(", ")}
                      >{`Copy ${count(approveMails.length)} to approve`}</CopyTextButton>
                    )}
                    {declineMails.length > 0 && (
                      <CopyTextButton
                        value={declineMails.join(", ")}
                      >{`Copy ${declineMails.length} pending ${declineMails.length === 1 ? "email" : "emails"} with no deposit`}</CopyTextButton>
                    )}
                    {wrongMails.length > 0 && (
                      <CopyTextButton
                        value={wrongMails.join(", ")}
                      >{`Copy ${count(wrongMails.length)} that must be declined`}</CopyTextButton>
                    )}
                  </div>
                  <p className="og-note">On Luma, search each email under Guests.</p>
                </>
              )}
            </>
          )}
          {actionRows.length > 0 && (
            <div className="flex flex-col gap-2" data-testid="luma-action">
              <h3 className="og-h2">Needs action on Luma</h3>
              <div className="og-table is-luma" role="table" aria-label="Luma requests that need action">
                {thead}
                {actionRows.map((r, i) => lumaRow(r, i, "luma-action-row"))}
              </div>
            </div>
          )}
          {/* the full list starts closed when it is long or the event is over, so Check a guest, the search and the
              deposits list stay near the top; a search opens it on the matching requests */}
          <Disclosure
            title={rows.length === 1 ? "Show the Luma request" : `Show all ${rows.length} Luma requests`}
            defaultOpen={rows.length <= LUMA_ROWS_OPEN && !ended}
            forceOpen={searching}
            className="og-luma-rows"
          >
            <div className="og-table is-luma" role="table" aria-label="Luma registrations">
              {thead}
              {shownRows.map((r, i) => lumaRow(r, i, "luma-row"))}
            </div>
            {searching && shownRows.length === 0 && (
              <p className="og-note py-3">No Luma request matches “{search.trim()}”.</p>
            )}
          </Disclosure>
        </div>
      )}
    </section>
  );
}
