import { afterEach, describe, expect, it, vi } from "vitest";

import { savedConnectorId } from "../savedSession";

/** The cookie a guest has whose last session was a WalletConnect one, as wagmi itself writes it. */
const WALLETCONNECT_STORE = {
  state: {
    connections: {
      __type: "Map",
      value: [
        [
          "wcuid",
          {
            accounts: ["0x71bE63f3384f5fb98995898A86B02Fb2426c5788"],
            chainId: 1,
            connector: { id: "walletConnect", name: "WalletConnect", type: "walletConnect", uid: "wcuid" },
          },
        ],
      ],
    },
    chainId: 1,
    current: "wcuid",
  },
  version: 3,
};

afterEach(() => {
  document.cookie = "wagmi.store=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("cookieAtLoad", () => {
  it("keeps the saved WalletConnect session that createConfig erases from the cookie", async () => {
    vi.stubEnv("NEXT_PUBLIC_REOWN_PROJECT_ID", process.env.NEXT_PUBLIC_REOWN_PROJECT_ID || "test-project");
    document.cookie = `wagmi.store=${encodeURIComponent(JSON.stringify(WALLETCONNECT_STORE))}`;
    expect(savedConnectorId()).toBe("walletConnect");

    const { cookieAtLoad, wagmiConfig } = await import("../wagmi");

    expect(wagmiConfig).toBeDefined();
    expect(savedConnectorId(cookieAtLoad)).toBe("walletConnect");
    // what the copy is for: wagmi's ssr start has already written its empty state over the live cookie
    expect(savedConnectorId()).toBeUndefined();
  });
});
