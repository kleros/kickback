import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("isMockWalletEnabled", () => {
  it.each([
    ["production", false],
    ["development", true],
    ["test", true],
  ])("NODE_ENV=%s: %s", async (nodeEnv, enabled) => {
    vi.stubEnv("NODE_ENV", nodeEnv);
    vi.resetModules();
    expect((await import("../mock-account")).isMockWalletEnabled).toBe(enabled);
  });

  it("a production build only for a local-chain test build", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_E2E_MOCK_WALLET", "1");
    vi.stubEnv("NEXT_PUBLIC_CHAIN", "mainnet");
    vi.resetModules();
    expect((await import("../mock-account")).isMockWalletEnabled).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_CHAIN", "hardhat");
    vi.resetModules();
    expect((await import("../mock-account")).isMockWalletEnabled).toBe(true);
  });
});
