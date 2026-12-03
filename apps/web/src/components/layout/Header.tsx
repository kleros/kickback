"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { useAccount } from "wagmi";

import { ConnectWallet } from "@/components/wallet/ConnectWallet";
import { WalletChip } from "@/components/wallet/WalletChip";

import { useRestoringWallet } from "@/lib/web3/useRestoringWallet";

import { isSepolia } from "@/config/chains";
import { paths } from "@/config/paths";
import { siteConfig } from "@/config/site";

import { GitHubIcon } from "./Footer";
import { ThemeToggle } from "./ThemeToggle";

/** Wordmark and wallet; clear over the aurora at the top, frosted once the page scrolls. */
export function Header() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="kb-header" data-scrolled={scrolled ? "" : undefined}>
      <div className="kb-page kb-header-row">
        <Link
          href={paths.home.getHref()}
          className="kb-wordmark"
          aria-label="Proof of Presence, powered by Kleros: home"
        >
          <span className="kb-brand-logo" role="img" aria-label="Kleros" />
          <span className="kb-brand-sep" aria-hidden />
          <span className="kb-brand-name">Proof of Presence</span>
        </Link>
        <div className="kb-header-right">
          {isSepolia && (
            <span className="kb-test-pill" data-testid="test-chain">
              Sepolia test
            </span>
          )}
          <a
            className="kb-icon-link"
            href={siteConfig.repo}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Code on GitHub"
          >
            <GitHubIcon />
          </a>
          <HeaderConnect />
          <WalletChip />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

/** Connect wallet in the header while no wallet is connected; the wallet chip takes its place once one is. */
function HeaderConnect() {
  const { isConnected } = useAccount();
  const restoring = useRestoringWallet();
  if (isConnected || restoring) return null;
  return <ConnectWallet text="Connect wallet" className="kb-header-connect" quiet />;
}
