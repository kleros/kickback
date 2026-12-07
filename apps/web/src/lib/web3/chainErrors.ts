/** Walks viem's nested error causes. */
const chain = (error: unknown) => {
  const out: { code?: number; name?: string }[] = [];
  for (let e = error as { code?: number; name?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e)
    out.push(e);
  return out;
};

/**
 * wallet_switchEthereumChain's "unknown chain" code, wherever viem nested it. wagmi's injected connector wraps every
 * switch failure other than a decline in viem's SwitchChainError, whose own code is also 4902, so only a 4902 from the
 * wallet itself counts (wagmi already adds the chain on a real 4902 from an injected wallet).
 */
export const isUnknownChain = (error: unknown): boolean =>
  chain(error).some((e) => e.code === 4902 && e.name !== "SwitchChainError");

/** The person declined in the wallet (EIP-1193 4001), wherever viem nested it. */
export const isRejected = (error: unknown): boolean =>
  chain(error).some((e) => e.code === 4001 || e.name === "UserRejectedRequestError");

/** A failed network switch, in plain words. */
export const switchErrorText = (error: unknown, chainName: string): string =>
  isRejected(error)
    ? "You declined the network switch in your wallet."
    : `Your wallet could not switch to ${chainName}. Switch the network in your wallet app, then try again.`;
