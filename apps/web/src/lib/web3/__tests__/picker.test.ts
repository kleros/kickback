import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => {
  const state = { status: "disconnected" as string };
  return {
    state,
    setState: (update: (x: typeof state) => typeof state) => Object.assign(state, update(state)),
  };
});
const reconnect = vi.hoisted(() => vi.fn());
const connectors = vi.hoisted(() => ({ list: [] as { id: string; type: string }[] }));

// cookieAtLoad follows document.cookie here, so each test sets the cookies "the page found"
vi.mock("../wagmi", () => ({
  wagmiConfig: config,
  get cookieAtLoad() {
    return document.cookie;
  },
}));
vi.mock("@wagmi/core", () => ({ reconnect, getConnectors: () => connectors.list }));

import {
  loadPicker,
  openPicker,
  pickerStore,
  preloadPicker,
  preloadPickerOnIntent,
  preloadPickerWhenIdle,
  resetPickerForTests,
  restoresThroughPicker,
  restoreWalletConnect,
  usePickerFailed,
  usePickerOpen,
} from "../picker";
import { hasSavedSession, savedConnectorId } from "../savedSession";

/** A stand-in for AppKit: open() opens it, and its state is pushed to subscribers. */
function fakePicker() {
  let open = false;
  const subscribers: ((s: { open: boolean }) => void)[] = [];
  const set = (next: boolean) => {
    open = next;
    subscribers.forEach((s) => s({ open }));
  };
  return {
    open: vi.fn(async (_options?: { view: string }) => set(true)),
    close: () => set(false),
    getState: () => ({ open }),
    subscribeState: (s: (state: { open: boolean }) => void) => void subscribers.push(s),
    ready: vi.fn(async () => {}),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const asModule = (picker: ReturnType<typeof fakePicker>) => ({ createPicker: vi.fn(() => picker) });

beforeEach(() => {
  config.state.status = "disconnected";
  reconnect.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.cookie = "wagmi.store=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

describe("loadPicker", () => {
  it("loads and creates the picker once, however many ask", async () => {
    const picker = fakePicker();
    const created = asModule(picker);
    const load = vi.fn(async () => created);
    resetPickerForTests(load as never);

    const [a, b] = await Promise.all([loadPicker(), loadPicker()]);
    preloadPicker();
    await loadPicker();

    expect(a).toBe(picker);
    expect(b).toBe(picker);
    expect(load).toHaveBeenCalledTimes(1);
    expect(created.createPicker).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed download", async () => {
    const picker = fakePicker();
    const load = vi.fn().mockRejectedValueOnce(new Error("ChunkLoadError")).mockResolvedValueOnce(asModule(picker));
    resetPickerForTests(load);

    await expect(loadPicker()).rejects.toThrow("ChunkLoadError");
    await expect(loadPicker()).resolves.toBe(picker);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("preloadPickerOnIntent", () => {
  const IPHONE =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
  const DESKTOP =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

  afterEach(() => {
    connectors.list = [];
    delete (window as { ethereum?: unknown }).ethereum;
  });

  function withWallet(userAgent: string) {
    vi.stubGlobal("navigator", { ...navigator, userAgent });
    (window as { ethereum?: unknown }).ethereum = { request: async () => null };
    connectors.list = [{ id: "io.metamask", type: "injected" }];
  }

  it("does not download the picker inside a wallet app's browser, where Connect connects directly", () => {
    withWallet(IPHONE);
    const load = vi.fn(async () => asModule(fakePicker()));
    resetPickerForTests(load as never);
    preloadPickerOnIntent();
    expect(load).not.toHaveBeenCalled();
  });

  it("starts the download on a desktop browser, where Connect opens the picker", () => {
    withWallet(DESKTOP);
    const load = vi.fn(async () => asModule(fakePicker()));
    resetPickerForTests(load as never);
    preloadPickerOnIntent();
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("openPicker", () => {
  it("counts as open from the press, while the picker loads, until the picker closes", async () => {
    const picker = fakePicker();
    const download = deferred<ReturnType<typeof asModule>>();
    resetPickerForTests((() => download.promise) as never);
    const { result } = renderHook(() => usePickerOpen());
    expect(result.current).toBe(false);

    let opened!: Promise<void>;
    act(() => {
      opened = openPicker();
    });
    expect(result.current).toBe(true);
    expect(pickerStore.get()).toEqual({ opening: true, open: false, failed: false });
    // a second press while it loads does not ask twice
    await act(() => openPicker());

    await act(async () => {
      download.resolve(asModule(picker));
      await opened;
    });
    expect(picker.open).toHaveBeenCalledTimes(1);
    expect(picker.open).toHaveBeenCalledWith({ view: "Connect" });
    expect(pickerStore.get()).toEqual({ opening: false, open: true, failed: false });
    expect(result.current).toBe(true);

    act(() => picker.close());
    expect(result.current).toBe(false);
  });

  it("lets Connect be pressed again when the picker could not load, and says so until the next press", async () => {
    const picker = fakePicker();
    const load = vi.fn().mockRejectedValueOnce(new Error("ChunkLoadError")).mockResolvedValueOnce(asModule(picker));
    resetPickerForTests(load);
    const { result } = renderHook(() => usePickerFailed());
    expect(result.current).toBe(false);

    await act(() => openPicker());
    expect(pickerStore.get()).toEqual({ opening: false, open: false, failed: true });
    expect(result.current).toBe(true);
    await act(() => openPicker());
    expect(picker.open).toHaveBeenCalledTimes(1);
    expect(pickerStore.get().open).toBe(true);
    expect(result.current).toBe(false);
  });
});

describe("preloadPickerWhenIdle", () => {
  it("waits for an idle moment after the page has loaded", () => {
    const load = vi.fn(async () => asModule(fakePicker()));
    resetPickerForTests(load as never);
    let idle: (() => void) | undefined;
    const requestIdleCallback = vi.fn((cb: () => void, options?: { timeout: number }) => {
      idle = cb;
      expect(options?.timeout).toBeGreaterThan(0);
      return 7;
    });
    vi.stubGlobal("requestIdleCallback", requestIdleCallback);
    vi.stubGlobal("cancelIdleCallback", vi.fn());

    // jsdom's document has finished loading: the idle wait starts at once
    preloadPickerWhenIdle();
    expect(requestIdleCallback).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    idle!();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("waits for the page's own reads to finish, and stay finished, before the idle wait", () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => asModule(fakePicker()));
    resetPickerForTests(load as never);
    const requestIdleCallback = vi.fn((cb: () => void) => {
      cb();
      return 1;
    });
    vi.stubGlobal("requestIdleCallback", requestIdleCallback);
    let busy = true;
    const listeners = new Set<() => void>();
    const changed = () => listeners.forEach((l) => l());

    preloadPickerWhenIdle({
      busy: () => busy,
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    });
    vi.advanceTimersByTime(5_000);
    expect(requestIdleCallback).not.toHaveBeenCalled();
    // a read ends and the next one starts within the quiet time: still waiting
    busy = false;
    changed();
    vi.advanceTimersByTime(200);
    busy = true;
    changed();
    vi.advanceTimersByTime(1_000);
    expect(requestIdleCallback).not.toHaveBeenCalled();
    busy = false;
    changed();
    vi.advanceTimersByTime(500);
    expect(requestIdleCallback).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it("stops waiting for reads that never end", () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => asModule(fakePicker()));
    resetPickerForTests(load as never);
    vi.stubGlobal(
      "requestIdleCallback",
      vi.fn((cb: () => void) => {
        cb();
        return 1;
      }),
    );
    preloadPickerWhenIdle({ busy: () => true, subscribe: () => () => {} });
    vi.advanceTimersByTime(14_999);
    expect(load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does nothing once cancelled (the page was left)", () => {
    const load = vi.fn(async () => asModule(fakePicker()));
    resetPickerForTests(load as never);
    let idle: (() => void) | undefined;
    vi.stubGlobal(
      "requestIdleCallback",
      vi.fn((cb: () => void) => {
        idle = cb;
        return 1;
      }),
    );
    const cancelIdleCallback = vi.fn();
    vi.stubGlobal("cancelIdleCallback", cancelIdleCallback);

    const cancel = preloadPickerWhenIdle();
    cancel();
    expect(cancelIdleCallback).toHaveBeenCalledWith(1);
    idle!();
    expect(load).not.toHaveBeenCalled();
  });

  it("waits a moment instead where the browser has no requestIdleCallback (Safari)", () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => asModule(fakePicker()));
    resetPickerForTests(load as never);
    vi.stubGlobal("requestIdleCallback", undefined);

    preloadPickerWhenIdle();
    expect(load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

/** wagmi's cookie, as its cookie storage writes it, with one saved connection. */
function saveConnection(connectorId: string | undefined) {
  const state = {
    state: {
      connections: {
        __type: "Map",
        value: connectorId
          ? [["uid-1", { accounts: ["0x1"], chainId: 1, connector: { id: connectorId, uid: "uid-1" } }]]
          : [],
      },
      chainId: 1,
      current: connectorId ? "uid-1" : null,
    },
    version: 2,
  };
  document.cookie = `wagmi.store=${encodeURIComponent(JSON.stringify(state))}`;
}

describe("a saved session", () => {
  it("is restored through the picker only when it is a WalletConnect one", () => {
    expect(restoresThroughPicker()).toBe(false);
    saveConnection("walletConnect");
    expect(savedConnectorId()).toBe("walletConnect");
    expect(hasSavedSession()).toBe(true);
    expect(restoresThroughPicker()).toBe(true);
    saveConnection("io.metamask");
    expect(restoresThroughPicker()).toBe(false);
    saveConnection(undefined);
    expect(savedConnectorId()).toBeUndefined();
    expect(hasSavedSession()).toBe(false);
  });

  it("an old email or social sign-in (AppKit's ID_AUTH, now turned off) is left to wagmi, which ends disconnected", () => {
    // no connector of the app matches it, so wagmi's own reconnect finds nothing and shows Connect: the picker is
    // not waited for, so the page never stays on "reconnecting"
    saveConnection("ID_AUTH");
    expect(hasSavedSession()).toBe(true);
    expect(restoresThroughPicker()).toBe(false);
  });

  it("reads nothing from a broken cookie", () => {
    document.cookie = "wagmi.store=%7Bnot-json";
    expect(savedConnectorId()).toBeUndefined();
    expect(hasSavedSession()).toBe(false);
  });

  it("shows as reconnecting while the picker loads, and wagmi reconnects if the picker did not", async () => {
    const picker = fakePicker();
    const download = deferred<ReturnType<typeof asModule>>();
    resetPickerForTests((() => download.promise) as never);

    const restoring = restoreWalletConnect();
    expect(config.state.status).toBe("reconnecting");
    download.resolve(asModule(picker));
    await restoring;
    expect(picker.ready).toHaveBeenCalled();
    expect(reconnect).toHaveBeenCalledWith(config);
  });

  it("leaves a restore the picker finished alone", async () => {
    const picker = fakePicker();
    picker.ready.mockImplementation(async () => {
      config.state.status = "connected";
    });
    resetPickerForTests((async () => asModule(picker)) as never);

    await restoreWalletConnect();
    expect(reconnect).not.toHaveBeenCalled();
    expect(config.state.status).toBe("connected");
  });

  it("falls back to disconnected (and a Connect button) when the picker cannot load", async () => {
    resetPickerForTests((async () => Promise.reject(new Error("offline"))) as never);
    await restoreWalletConnect();
    expect(config.state.status).toBe("disconnected");
  });
});
