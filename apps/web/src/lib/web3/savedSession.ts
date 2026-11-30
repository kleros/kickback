/** wagmi's saved state (`wagmi.store` in its cookie storage), as far as this app reads it. */
interface SavedState {
  state?: {
    current?: string | null;
    connections?: { __type?: string; value?: [string, { connector?: { id?: string } }][] };
  };
}

function readSaved(cookie: string): SavedState | undefined {
  try {
    const raw = cookie
      .split("; ")
      .find((c) => c.startsWith("wagmi.store="))
      ?.slice("wagmi.store=".length);
    if (!raw) return undefined;
    return JSON.parse(decodeURIComponent(raw)) as SavedState;
  } catch {
    return undefined;
  }
}

const browserCookie = () => (typeof document === "undefined" ? "" : document.cookie);

/** A connection that wagmi saved in its cookie and will try to restore on load. */
export function hasSavedSession(cookie = browserCookie()) {
  const current = readSaved(cookie)?.state?.current;
  return typeof current === "string" && current.length > 0;
}

/** The connector of the saved connection ("injected", an EIP-6963 wallet's id, "walletConnect", ...), if any. */
export function savedConnectorId(cookie = browserCookie()): string | undefined {
  const state = readSaved(cookie)?.state;
  const current = state?.current;
  if (typeof current !== "string" || !current) return undefined;
  return state?.connections?.value?.find(([uid]) => uid === current)?.[1]?.connector?.id;
}
