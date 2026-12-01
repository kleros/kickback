"use client";

import Link from "next/link";

import { useAccount } from "wagmi";

import { EventsList, listedEvents } from "@/features/event";
import { useMyEvents } from "@/features/organise";

import { ConnectWallet } from "@/components/wallet/ConnectWallet";

import { useRestoringWallet } from "@/lib/web3/useRestoringWallet";

import { paths } from "@/config/paths";

import { organiserStatus } from "./organiserStatus";

/**
 * No public or featured events: Kickback is a tool, not a listing, and guests arrive from Luma.
 * A connected wallet sees the events it created, as its own record; with none, a one-line note.
 */
export function HomeEvents() {
  const { address } = useAccount();
  const mine = useMyEvents();
  // no Connect button flashing while a saved wallet reconnects on load
  const restoring = useRestoringWallet();
  const rows = address ? listedEvents((mine.data ?? []).map((row) => ({ contract: row.contract }))) : [];
  return (
    <>
      {!address && !restoring && (
        <div className="home-empty-panel">
          <p className="home-empty">
            Guests find each event on Luma. Connect the wallet you created your events with to see them here.
          </p>
          <div className="home-connect">
            <ConnectWallet text="Connect wallet" />
          </div>
        </div>
      )}
      {address && rows.length === 0 && !mine.isLoading && (
        <div className="home-empty-panel">
          <p className="home-empty">No events created yet. Guests find each event on Luma.</p>
        </div>
      )}
      {rows.length > 0 && (
        <>
          <h3 className="home-eyebrow home-mine">Events you organized</h3>
          <EventsList
            rows={rows}
            hrefOf={(row) => paths.organiseEvent.getHref(row.contract)}
            statusOf={organiserStatus}
          />
          {(mine.data?.length ?? 0) > rows.length && (
            <Link href={paths.organise.getHref()} className="kb-link kb-tap text-sm">
              See all in Manage your events
            </Link>
          )}
        </>
      )}
    </>
  );
}
