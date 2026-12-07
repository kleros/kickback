"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { Button } from "react-aria-components";
import { isAddressEqual, zeroAddress, type Address } from "viem";

import { Refusal } from "@/components/Refusal";
import { CopyButton } from "@/components/ui/CopyButton";
import { GradientButton } from "@/components/ui/GradientButton";
import { SegmentedNav } from "@/components/ui/SegmentedNav";
import { ConnectWallet } from "@/components/wallet/ConnectWallet";

import { EventRefused } from "@/lib/presence";

import { paths } from "@/config/paths";

import { Messages } from "./Messages";
import { PhasePill, TxLink } from "./parts";
import {
  isEventAddress,
  OrganiserEventContext,
  useOrganiserEventSource,
  type OrganiserEvent,
} from "../hooks/useOrganiserEvent";
import { shortHex } from "../model/view";
import { tx } from "../operations/tx";

export const organiserTabs = (address: string) => [
  { href: paths.organiseEvent.getHref(address), label: "Overview" },
  { href: paths.organiseEvent.getHref(address, undefined, "guests"), label: "Guests" },
  { href: paths.organiseEvent.getHref(address, undefined, "attendance"), label: "Attendance" },
  { href: paths.organiseEvent.getHref(address, undefined, "payout"), label: "Payout" },
];

/** Whose send holds this wallet's buttons, when this page did not start it. */
const ELSEWHERE_TEXT = {
  other: "A transaction you sent from this wallet for another event",
  create: "The event you are creating from this wallet",
  this: "A transaction you sent from this wallet for this event",
  unknown: "A transaction you sent from this wallet",
} as const;

export function ShellView({
  address,
  pathname,
  event,
  children,
}: {
  address: Address;
  pathname: string;
  event: OrganiserEvent;
  children: ReactNode;
}) {
  const data = event.overview.data;
  // the browser refused to copy the contract address: show it in full, to copy by hand
  const [copyFailed, setCopyFailed] = useState(false);
  useEffect(() => setCopyFailed(false), [address]);
  const tabs = organiserTabs(address);
  const current = tabs.find((tab) => tab.href.split("?")[0] === pathname)?.href ?? tabs[0]!.href;
  const back = (
    <div className="og-head">
      <Link href={paths.organise.getHref()} className="kb-link kb-tap text-sm">
        ← Manage your events
      </Link>
    </div>
  );
  // not an event at all: a plain refusal, whatever wallet is connected (no event layout, no Connect prompt)
  const error = event.overview.error;
  const refused = !isEventAddress(address) ? "not-address" : error instanceof EventRefused ? error.reason : null;
  if (refused)
    return (
      <div className="og-page og-narrow og-first-screen" data-testid="organiser-refused">
        {back}
        <Refusal
          reason={refused}
          address={address}
          footer={
            // the wallet hint only for an address with no contract (a wallet); a cut link is told to check it
            refused === "no-contract" ? (
              <p>
                If this is your wallet address, your events are listed under{" "}
                <Link href={paths.organise.getHref()} className="kb-link kb-tap">
                  Manage your events
                </Link>
                .
              </p>
            ) : refused === "bad-checksum" ? (
              <p>
                Open the event from{" "}
                <Link href={paths.organise.getHref()} className="kb-link kb-tap">
                  Manage your events
                </Link>{" "}
                or from its Luma page.
              </p>
            ) : refused === "not-address" ? (
              <p>
                Check that you copied the whole link, or open{" "}
                <Link href={paths.organise.getHref()} className="kb-link kb-tap">
                  Manage your events
                </Link>
                .
              </p>
            ) : (
              <p>
                Your events are listed under{" "}
                <Link href={paths.organise.getHref()} className="kb-link kb-tap">
                  Manage your events
                </Link>
                .
              </p>
            )
          }
        />
      </div>
    );
  // a saved wallet is still reconnecting, or the owner is not known yet: nothing of the event, no Connect button
  if (event.restoring || (!data && !event.overview.isError))
    return (
      <div className="og-page og-narrow og-first-screen" data-testid="organiser-restoring">
        {back}
        {/* the locked card's footprint, so the card that replaces it moves nothing below */}
        <section className="og-card og-locked flex flex-col gap-3" aria-hidden="true">
          <div className="kb-skel og-skel-h2" />
          <div className="kb-skel og-skel-note" />
          <div className="og-actions">
            <div className="kb-skel og-skel-btn" />
          </div>
        </section>
        <p className="sr-only" role="status">
          Loading…
        </p>
      </div>
    );
  // the organiser page is for the organiser's wallet only: anyone else sees nothing of the event
  const locked = !event.connected || (!!data && !event.isOwner);
  if (!locked && !data)
    return (
      <div className="og-page og-narrow og-first-screen" data-testid="organiser-read-error">
        {back}
        <p className="og-err" role="alert" data-testid="read-error">
          The network did not answer. Reload to try again.
        </p>
      </div>
    );
  // the connected wallet was offered this event (transferOwnership): it can accept here, still without seeing the event
  const offered =
    locked &&
    !!data &&
    !!event.account &&
    data.event.pendingOwner.toLowerCase() !== zeroAddress &&
    isAddressEqual(event.account, data.event.pendingOwner);
  if (locked)
    return (
      <div className="og-page og-narrow og-first-screen" data-testid="organiser-locked">
        <div className="og-head">
          <Link href={paths.organise.getHref()} className="kb-link kb-tap text-sm">
            ← Manage your events
          </Link>
        </div>
        <section className="og-card og-locked flex flex-col gap-3">
          <h1 className="og-h2">Only the organiser can open this page</h1>
          {offered ? (
            <>
              <p className="og-note" data-testid="handover-offered">
                This event&apos;s organiser offered it to this wallet. Accept the handover to manage it.
              </p>
              {!event.onChain ? (
                <div className="og-actions">
                  <p className="og-note">Your wallet is on another network.</p>
                  <ConnectWallet className="is-quiet" />
                </div>
              ) : (
                <div className="og-actions">
                  <GradientButton
                    isDisabled={event.busy}
                    data-testid="accept-handover"
                    onPress={() =>
                      event.run(
                        "Accept handover",
                        () => tx.acceptOwnership(address),
                        "You are now this event's organiser.",
                        undefined,
                        {
                          NotPendingOwner:
                            "This wallet is no longer offered this event. The organiser may have offered it to another wallet. Nothing was sent.",
                        },
                        { pending: "Accepting the handover… Waiting for confirmation." },
                      )
                    }
                  >
                    Accept the handover
                  </GradientButton>
                </div>
              )}
              <Messages event={event} />
            </>
          ) : !event.connected ? (
            <>
              <p className="og-note">Connect this event&apos;s organiser wallet to manage it.</p>
              <div className="og-actions">
                <ConnectWallet text="Connect wallet" />
              </div>
            </>
          ) : (
            <p className="og-note" data-testid="not-owner">
              The connected wallet is not this event&apos;s organiser. Switch to the organiser&apos;s wallet, or open{" "}
              <Link href={paths.organise.getHref()} className="kb-link kb-tap">
                Manage your events
              </Link>{" "}
              to see the events of the connected wallet.
            </p>
          )}
        </section>
      </div>
    );
  return (
    <OrganiserEventContext.Provider value={event}>
      <div className="og-page">
        <div className="og-head">
          <Link href={paths.organise.getHref()} className="kb-link kb-tap text-sm">
            ← Manage your events
          </Link>
          <div className="og-head-row">
            <h1 className="og-title" data-testid="event-name">
              <bdi>{data?.event.eventName}</bdi>
            </h1>
            {event.phase && <PhasePill phase={event.phase} event={event.overview.data?.event} />}
          </div>
          <div className="og-head-row">
            <span className="og-addr" title="The event's own contract: it holds the deposits. Not a wallet.">
              <span className="og-note mr-1.5 font-sans">Event contract</span>
              {copyFailed ? <span className="kb-select">{address}</span> : shortHex(address)}
              <CopyButton value={address} label="Copy contract address" onFailed={() => setCopyFailed(true)} />
            </span>
            <Link href={paths.event.getHref(address)} className="kb-link kb-tap text-sm" target="_blank" rel="noopener">
              Guest page ↗
            </Link>
          </div>
          {copyFailed && (
            <p role="status" className="og-note">
              Could not copy. Press and hold the address to copy.
            </p>
          )}
        </div>
        <div className="og-nav-scroll">
          <SegmentedNav items={tabs} current={current} label="Organiser" />
        </div>
        {event.connected && !event.onChain && (
          <div className="og-actions">
            <p className="og-note">Your wallet is on another network.</p>
            <ConnectWallet className="is-quiet" />
          </div>
        )}
        {event.isOwner && event.earlier && !event.earlier.contractAccount && (
          <p className="og-note" role="status" data-testid="earlier-pending">
            A transaction you sent from this wallet is still confirming (<TxLink tx={event.earlier.hash} />
            ). The buttons are locked until it is confirmed.
          </p>
        )}
        {event.isOwner && event.earlier?.contractAccount && (
          <p className="og-note" role="status" data-testid="earlier-pending">
            Your wallet is a Safe or smart account: this action is waiting in its queue. Approve or reject it there. The
            buttons are locked until then.{" "}
            <Button className="kb-link kb-tap" onPress={event.earlier.forget}>
              I rejected it in my wallet, send again
            </Button>
          </p>
        )}
        {event.isOwner && event.elsewhere && (
          <p className="og-note" role="status" data-testid="elsewhere-pending">
            {event.elsewhere.hash ? (
              <>
                {ELSEWHERE_TEXT[event.elsewhere.where]} is still confirming (<TxLink tx={event.elsewhere.hash} />
                ). The buttons unlock when it is confirmed.
              </>
            ) : (
              "Your wallet has another request open. The buttons unlock when it is done."
            )}
          </p>
        )}
        {children}
      </div>
    </OrganiserEventContext.Provider>
  );
}

/** Event head, phase in plain words, and the four tabs under one sliding pill. */
export function OrganiserShell({ address, children }: { address: Address; children: ReactNode }) {
  const event = useOrganiserEventSource(address);
  const pathname = usePathname() ?? `/organise/${address}`;
  return (
    <ShellView address={address} pathname={pathname} event={event}>
      {children}
    </ShellView>
  );
}
