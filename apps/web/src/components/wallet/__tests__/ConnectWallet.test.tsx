import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ConnectWallet } from "../ConnectWallet";

const picker = vi.hoisted(() => ({ failed: false }));
vi.mock("wagmi", () => ({
  useAccount: () => ({ address: undefined, isConnected: false, chainId: undefined, status: "disconnected" }),
  useSwitchChain: () => ({
    switchChain: vi.fn(),
    switchChainAsync: vi.fn(),
    isPending: false,
    error: null,
    reset: vi.fn(),
  }),
}));
vi.mock("@wagmi/core", () => ({ getConnectorClient: vi.fn() }));
vi.mock("@/lib/web3/wagmi", () => ({ wagmiConfig: {} }));
vi.mock("@/lib/web3/connect", () => ({ connectWallet: vi.fn() }));
vi.mock("@/lib/web3/picker", () => ({
  openPicker: vi.fn(),
  preloadPickerOnIntent: vi.fn(),
  usePickerOpen: () => false,
  usePickerFailed: () => picker.failed,
}));

describe("ConnectWallet", () => {
  it("says the wallet list did not load after a press that opened nothing", () => {
    picker.failed = true;
    render(<ConnectWallet />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not open the wallet list. Try again.");
  });

  it("says nothing in the header, and nothing before a failed press", () => {
    picker.failed = true;
    const { unmount } = render(<ConnectWallet quiet />);
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();
    picker.failed = false;
    render(<ConnectWallet />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
