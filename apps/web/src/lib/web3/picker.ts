"use client";

import { useSyncExternalStore } from "react";

import { reconnect } from "@wagmi/core";

import type { Picker } from "./appkit";
import { installedWallets, inWalletApp } from "./connect";
import { savedConnectorId } from "./savedSession";
import { cookieAtLoad, wagmiConfig } from "./wagmi";

/**
 * The wallet picker (AppKit and WalletConnect), loaded only when it may be needed: after the page has loaded and the
 * browser is idle, when a guest reaches for "Connect wallet", or at once when the last session was a WalletConnect
 * one (only the picker's code can restore it). Everything else (reading the chain, a wallet in this browser,
 * sending) works through the plain wagmi config without it.
 */

export interface PickerState {
  /** A press is waiting for the picker's code before it can open. */
  opening: boolean;
  /** The picker is open. */
  open: boolean;
  /** The last press could not load the picker (the connection dropped): Connect says so until the next press. */
  failed: boolean;
}

const CLOSED: PickerState = { opening: false, open: false, failed: false };
let state: PickerState = CLOSED;
const listeners = new Set<() => void>();

function setState(next: Partial<PickerState>) {
  const merged = { ...state, ...next };
  if (merged.opening === state.opening && merged.open === state.open && merged.failed === state.failed) return;
  state = merged;
  listeners.forEach((listener) => listener());
}

/** The picker's open state, for components that are not React (and for tests). */
export const pickerStore = {
  get: (): PickerState => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

/** True while the picker is open, or a press is waiting for it to load: a second press would do nothing. */
export function usePickerOpen() {
  const { opening, open } = useSyncExternalStore(pickerStore.subscribe, pickerStore.get, () => CLOSED);
  return opening || open;
}

/** True when the last press could not load the picker: nothing opened, so Connect says so. */
export function usePickerFailed() {
  return useSyncExternalStore(
    pickerStore.subscribe,
    () => pickerStore.get().failed,
    () => false,
  );
}

/** How the picker's module is loaded; replaced in unit tests. */
let importPicker = () => import(/* webpackChunkName: "wallet-picker" */ "./appkit");

let loading: Promise<Picker> | undefined;

/** Loads and creates the picker once; a failed load (a dropped connection) is tried again on the next call. */
export function loadPicker(): Promise<Picker> {
  loading ??= importPicker().then(
    ({ createPicker }) => {
      const picker = createPicker();
      picker.subscribeState((s) => setState({ open: s.open }));
      return picker;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/** Starts loading the picker without waiting for it (a press is likely: pointer down or focus on Connect). */
export function preloadPicker() {
  if (typeof window === "undefined") return;
  loadPicker().catch(() => {});
}

/**
 * Starts loading the picker when a guest reaches for Connect (pointer down, focus), unless that press will not need
 * it: inside a wallet app's browser with its one wallet, Connect connects straight to that wallet (see
 * `connectWallet`), and the picker loads only if the wallet declines.
 */
export function preloadPickerOnIntent() {
  if (typeof window === "undefined") return;
  if (inWalletApp() && installedWallets().length === 1) return;
  preloadPicker();
}

/** Opens the picker on its wallet list, loading it first if it has not loaded yet. */
export async function openPicker() {
  if (state.opening) return;
  setState({ opening: true, failed: false });
  try {
    const picker = await loadPicker();
    await picker.open({ view: "Connect" });
    setState({ open: picker.getState().open });
  } catch {
    // the picker's code did not load (the connection dropped): Connect is pressable again, loads it again, and says
    // why nothing opened
    setState({ failed: true });
  } finally {
    setState({ opening: false });
  }
}

/** What the page is busy with that the picker's download should not slow down: its own chain reads. */
export interface PageActivity {
  /** True while the page is reading (the chain, the event). */
  busy: () => boolean;
  /** Calls back when that may have changed; returns an unsubscribe. */
  subscribe: (onChange: () => void) => () => void;
}

/** How long the page's reads must have been quiet, and the longest the picker waits for them after the load. */
const QUIET_MS = 500;
const MAX_WAIT_MS = 15_000;

/**
 * Loads the picker once the page has loaded, its own reads (`activity`) have finished, and the browser is idle (or
 * `timeout` ms have passed). On slow wifi the picker's download would otherwise share the line with the reads that
 * make the deposit card usable. Returns a cancel.
 */
export function preloadPickerWhenIdle(activity?: PageActivity, timeout = 5_000): () => void {
  if (typeof window === "undefined") return () => {};
  let cancelled = false;
  let idleId: number | undefined;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let unsubscribe: (() => void) | undefined;
  const later = (run: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.delete(id);
      run();
    }, ms);
    timers.add(id);
  };

  const idle = () => {
    if (cancelled || idleId !== undefined) return;
    unsubscribe?.();
    if (typeof window.requestIdleCallback === "function")
      idleId = window.requestIdleCallback(() => !cancelled && preloadPicker(), { timeout });
    // Safari has no requestIdleCallback: a short wait stands in for it
    else later(() => !cancelled && preloadPicker(), 1_000);
  };
  // quiet: the page has not been reading for QUIET_MS (one read often starts as the one before it ends)
  const whenQuiet = () => {
    if (!activity) return idle();
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (quietTimer !== undefined) {
        clearTimeout(quietTimer);
        timers.delete(quietTimer);
        quietTimer = undefined;
      }
      if (activity.busy()) return;
      quietTimer = setTimeout(() => {
        if (quietTimer !== undefined) timers.delete(quietTimer);
        quietTimer = undefined;
        if (!activity.busy()) idle();
      }, QUIET_MS);
      timers.add(quietTimer);
    };
    unsubscribe = activity.subscribe(check);
    check();
    later(idle, MAX_WAIT_MS);
  };
  const loaded = () => !cancelled && whenQuiet();
  if (document.readyState === "complete") loaded();
  else window.addEventListener("load", loaded, { once: true });
  return () => {
    cancelled = true;
    window.removeEventListener("load", loaded);
    unsubscribe?.();
    if (idleId !== undefined) window.cancelIdleCallback?.(idleId);
    timers.forEach(clearTimeout);
    timers.clear();
  };
}

/**
 * The saved session is a WalletConnect one: only the picker can restore it, so wagmi must not try before it. Read
 * from the cookies as the page found them (`cookieAtLoad`): wagmi has already rewritten its own by the time React
 * mounts.
 */
export const restoresThroughPicker = (cookie: string = cookieAtLoad) =>
  typeof document !== "undefined" && savedConnectorId(cookie) === "walletConnect";

/**
 * Restores a saved WalletConnect session: wagmi reports "reconnecting" while the picker loads (so the page shows
 * the wallet being restored, not a Connect button), then the picker's start reconnects it. Should that not happen,
 * wagmi reconnects itself, now with the WalletConnect connector the picker added.
 */
export async function restoreWalletConnect() {
  wagmiConfig.setState((x) => ({ ...x, status: "reconnecting" }));
  try {
    const picker = await loadPicker();
    await Promise.race([picker.ready(), new Promise((resolve) => setTimeout(resolve, 10_000))]);
    if (wagmiConfig.state.status === "reconnecting") await reconnect(wagmiConfig);
  } catch {
    if (wagmiConfig.state.status === "reconnecting") wagmiConfig.setState((x) => ({ ...x, status: "disconnected" }));
  }
}

/** For unit tests: a fresh module state and a stand-in for the picker's module. */
export function resetPickerForTests(load?: typeof importPicker) {
  state = CLOSED;
  listeners.clear();
  loading = undefined;
  if (load) importPicker = load;
}
