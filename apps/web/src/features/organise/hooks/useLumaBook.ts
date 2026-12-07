"use client";

import { useCallback, useEffect, useState } from "react";

import { addNames, lumaUnsaved, readNames, type LumaBook } from "../model/lumaBook";

/**
 * The organiser's local Luma names and request statuses for one event, shared by the tabs. Names belong to the organiser
 * wallet that loaded them (`owner`, the connected wallet while it is the event's organiser) and are read only while
 * `enabled`.
 */
export function useLumaBook(contract: string, owner: string | undefined, enabled: boolean) {
  const [names, setNames] = useState<LumaBook>({});
  useEffect(() => {
    const load = () => {
      setNames(owner && enabled ? readNames(contract, owner) : {});
    };
    load();
    window.addEventListener("storage", load);
    window.addEventListener("kb-luma", load);
    return () => {
      window.removeEventListener("storage", load);
      window.removeEventListener("kb-luma", load);
    };
  }, [contract, owner, enabled]);
  const add = useCallback(
    (rows: Parameters<typeof addNames>[2]) => {
      if (!enabled || !owner) return;
      setNames(addNames(contract, owner, rows));
      window.dispatchEvent(new Event("kb-luma"));
    },
    [contract, owner, enabled],
  );
  const nameOf = useCallback(
    (wallet: string) => (enabled ? names[wallet.toLowerCase()]?.name : undefined),
    [names, enabled],
  );
  const lumaOf = useCallback((wallet: string) => names[wallet.toLowerCase()]?.luma, [names]);
  return { names: enabled ? names : {}, add, nameOf, lumaOf };
}

/** True while something the organiser loaded for this event could not be kept in this browser (storage full or blocked). */
export function useLumaUnsaved(contract: string | undefined): boolean {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const load = () => setFailed(!!contract && lumaUnsaved(contract));
    load();
    window.addEventListener("kb-luma-unsaved", load);
    return () => window.removeEventListener("kb-luma-unsaved", load);
  }, [contract]);
  return failed;
}
