import { createConfig, injected, type Config } from "@wagmi/core";
import { fallback, http, type Transport } from "viem";
import { cookieStorage, createStorage } from "wagmi";

import { DEFAULT_CHAIN, DEFAULT_CHAIN_ID } from "@/config/chains";
import { env } from "@/config/env";
import { transports } from "@/config/rpc";

/**
 * The app's one wagmi config, built without the wallet picker so the page can read the chain, restore a session
 * and connect a wallet in this browser (an extension, or the browser inside a wallet app) before the picker's
 * code has loaded. The picker (`./appkit`, loaded through `./picker`) adds WalletConnect to this same config.
 */

const LOCAL_NODE = /^https?:\/\/(127\.0\.0\.1|localhost)([:/]|$)/;

const defaultRpc: string | undefined = DEFAULT_CHAIN.rpcUrls.default.http[0];

/** Reown's RPC, the fallback AppKit's adapter gave Ethereum and Sepolia. Never for a local node (a fork answers as
 * chainId 1, and a fallback would read the real Ethereum instead). */
export const reownRpcUrl = (chainId: number, projectId: string) => {
  const url = new URL("https://rpc.walletconnect.org/v1/");
  url.searchParams.set("chainId", `eip155:${chainId}`);
  url.searchParams.set("projectId", projectId);
  return url.toString();
};

const REOWN_RPC_CHAINS: readonly number[] = [1, 11155111];

function chainTransport(): Transport {
  const own = transports[DEFAULT_CHAIN_ID];
  if (!REOWN_RPC_CHAINS.includes(DEFAULT_CHAIN_ID) || (defaultRpc && LOCAL_NODE.test(defaultRpc))) return own;
  return fallback([own, http(reownRpcUrl(DEFAULT_CHAIN_ID, env.REOWN_PROJECT_ID))]);
}

/**
 * The page's cookies as they were when this module loaded, before `createConfig` below runs: with `ssr: true` wagmi
 * writes its empty initial state to the `wagmi.store` cookie straight away, erasing the saved session. Read it only
 * for decisions made at load (which wallet to restore); after a connect or a disconnect it is out of date.
 */
export const cookieAtLoad = typeof document === "undefined" ? "" : document.cookie;

// typed as any config, as the adapter's was: code that takes a chain id from a wallet keeps it a number
export const wagmiConfig: Config = createConfig({
  chains: [DEFAULT_CHAIN],
  // the wallet in this browser, without the picker; EIP-6963 wallets are found by wagmi itself
  connectors: [injected({ shimDisconnect: true })],
  transports: { [DEFAULT_CHAIN_ID]: chainTransport() } as Record<typeof DEFAULT_CHAIN_ID, Transport>,
  storage: createStorage({ storage: cookieStorage }),
  ssr: true,
  batch: { multicall: true },
});
