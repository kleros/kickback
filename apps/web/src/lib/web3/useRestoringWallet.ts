"use client";

import { useEffect, useState } from "react";

import { useAccount } from "wagmi";

import { hasSavedSession } from "./savedSession";
import { cookieAtLoad } from "./wagmi";

/**
 * wagmi rewrites its cookie while the page loads, so until it has had its try at reconnecting, the saved session is
 * read from the cookies as the page found them; after that its cookie is current again (a connect or disconnect
 * since the load is in it, and not in the copy).
 */
let firstTryDone = false;
const savedSession = () => (firstTryDone ? hasSavedSession() : hasSavedSession(cookieAtLoad));

/**
 * True while a saved wallet may still be reconnecting on page load. wagmi reports "disconnected" until its
 * reconnect starts (and in the server HTML), so a bare `status === "reconnecting"` lets a Connect button flash.
 * Until the page has mounted the answer is unknown and counts as restoring; after that, a saved session counts
 * until wagmi has had its try (or 4 s have passed).
 */
export function useRestoringWallet() {
  const { address, status } = useAccount();
  const [saved, setSaved] = useState<boolean | null>(null);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    setSaved(savedSession());
    const timer = setTimeout(() => {
      firstTryDone = true;
      setTried(true);
    }, 4_000);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (status === "reconnecting" || status === "connected") {
      firstTryDone = true;
      setTried(true);
    }
  }, [status]);
  if (address) return false;
  if (status === "reconnecting") return true;
  if (saved === null) return true;
  return saved && !tried;
}
