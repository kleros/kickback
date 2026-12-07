import { hardhat, mainnet, sepolia, type AppKitNetwork } from "@reown/appkit/networks";
import { createAppKit } from "@reown/appkit/react";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";

import { DEFAULT_CHAIN, DEFAULT_CHAIN_ID, isLocalChainEnabled, isSepolia, MAINNET_DEFAULT_RPC } from "@/config/chains";
import { env } from "@/config/env";
import { siteConfig } from "@/config/site";

import { wagmiConfig } from "./wagmi";

/**
 * The wallet picker (AppKit, with WalletConnect). Only ever loaded through `./picker`: it is most of the page's
 * JavaScript, and a guest on slow wifi gets the page, the chain and their browser's own wallet without it.
 */

/** The one network the app runs on, chosen by NEXT_PUBLIC_CHAIN, with the RPC `config/chains` gave it. */
const defaultNetwork: AppKitNetwork = {
  ...(isLocalChainEnabled ? hardhat : isSepolia ? sepolia : mainnet),
  rpcUrls: DEFAULT_CHAIN.rpcUrls,
};

if (defaultNetwork.id !== DEFAULT_CHAIN_ID) {
  throw new Error(`Chain config drift: AppKit default network is ${defaultNetwork.id}, expected ${DEFAULT_CHAIN_ID}`);
}

const networks: [AppKitNetwork, ...AppKitNetwork[]] = [defaultNetwork];

const defaultRpc: string | undefined = DEFAULT_CHAIN.rpcUrls.default.http[0];

// Signing through the mock connector goes to the network's default RPC, which AppKit
// otherwise points at its own Blockchain API instead of the configured transport.
const customRpcUrls =
  defaultRpc && defaultRpc !== MAINNET_DEFAULT_RPC
    ? { [`eip155:${DEFAULT_CHAIN_ID}` as const]: [{ url: defaultRpc }] }
    : undefined;

const siteUrl = () =>
  env.SITE_URL ?? (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");

/**
 * The adapter for the app's own wagmi config: the page connected, restored and sent through it before the picker
 * loaded, so the picker must use that config, not one of its own. The adapter's constructor builds a config of its
 * own anyway; it is replaced before AppKit sees the adapter.
 */
export function sharedAdapter() {
  const adapter = new WagmiAdapter({
    networks,
    projectId: env.REOWN_PROJECT_ID,
    customRpcUrls,
    multiInjectedProviderDiscovery: false,
    storage: null,
    ssr: true,
  });
  adapter.wagmiConfig = wagmiConfig;

  const internals = adapter as unknown as { addWagmiConnectors?: () => void };
  // the adapter would add a second "injected" connector beside the config's own (and an email/social one, which
  // this app turns off): the config already has the browser's wallet, so it adds nothing
  if (typeof internals.addWagmiConnectors === "function") internals.addWagmiConnectors = () => {};

  // On start AppKit reconnects every connector it knows. Once the page has a wallet connected, or is connecting
  // one, that would flip wagmi back to "reconnecting" under a deposit in progress: it only runs while nothing is
  // connected (a WalletConnect session being restored, see `./picker`).
  const syncConnections = adapter.syncConnections.bind(adapter);
  adapter.syncConnections = (...args: Parameters<typeof syncConnections>) =>
    wagmiConfig.state.status === "connected" || wagmiConfig.state.status === "connecting"
      ? Promise.resolve()
      : syncConnections(...args);
  return adapter;
}

export function createPicker() {
  return createAppKit({
    adapters: [sharedAdapter()],
    networks,
    defaultNetwork,
    customRpcUrls,
    projectId: env.REOWN_PROJECT_ID,
    metadata: {
      name: siteConfig.name,
      description: siteConfig.description,
      url: siteUrl(),
      // wallets show this on the connect and sign prompts; many cannot draw SVG
      icons: [new URL("/img/kleros-symbol-512.png", siteUrl()).href],
    },
    enableCoinbase: false,
    // the app shows a wallet on another network itself, with a switch button; AppKit's modal would cover it
    allowUnsupportedChain: true,
    // just wallets: no email or social sign-in, swaps, buying or sending inside the modal
    features: {
      analytics: false,
      email: false,
      socials: false,
      swaps: false,
      onramp: false,
      send: false,
      history: false,
    },
  });
}

export type Picker = ReturnType<typeof createPicker>;
