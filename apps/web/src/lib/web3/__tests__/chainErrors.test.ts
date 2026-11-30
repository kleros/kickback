import { SwitchChainError } from "viem";
import { describe, expect, it } from "vitest";

import { isRejected, isUnknownChain } from "../chainErrors";

const rpc = (code: number, message = "x") => Object.assign(new Error(message), { code });

describe("isUnknownChain", () => {
  it("is false for a switch the wallet does not support (4200), wrapped by wagmi", () => {
    expect(isUnknownChain(new SwitchChainError(rpc(4200, "method not supported")))).toBe(false);
  });
  it("is false for an internal wallet error (-32603), wrapped by wagmi", () => {
    expect(isUnknownChain(new SwitchChainError(rpc(-32603)))).toBe(false);
  });
  it("is true for a wallet's own 4902, raw or nested", () => {
    expect(isUnknownChain(rpc(4902))).toBe(true);
    expect(isUnknownChain(new SwitchChainError(rpc(4902)))).toBe(true);
  });
  it("tells a decline apart", () => {
    expect(isRejected(rpc(4001))).toBe(true);
    expect(isRejected(new SwitchChainError(rpc(4200)))).toBe(false);
  });
});
