"use client";

import { useEffect, useState, type ReactNode } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";

import { inWalletApp } from "@/lib/web3/connect";
import { installMockWallet } from "@/lib/web3/mock-wallet";
import { preloadPickerWhenIdle, restoresThroughPicker, restoreWalletConnect } from "@/lib/web3/picker";
import { wagmiConfig } from "@/lib/web3/wagmi";

export default function Web3Providers({ children }: { children: ReactNode }) {
  // a saved WalletConnect session is restored by the picker once it loads: wagmi trying first, without the
  // WalletConnect connector, would forget it (read once, on the client; the server renders nothing from it)
  const [throughPicker] = useState(restoresThroughPicker);
  const queryClient = useQueryClient();

  useEffect(installMockWallet, []);

  useEffect(() => {
    if (throughPicker) {
      void restoreWalletConnect();
      return;
    }
    // inside a wallet app's browser the wallet connects without the picker: its download would only compete with
    // the guest's deposit on slow mobile data (a press of Connect still loads it if the wallet declines)
    if (inWalletApp()) return;
    // after the page's own reads (the event, the chain), which make the deposit card usable
    return preloadPickerWhenIdle({
      busy: () => queryClient.isFetching() > 0,
      subscribe: (onChange) => queryClient.getQueryCache().subscribe(onChange),
    });
  }, [throughPicker, queryClient]);

  return (
    <WagmiProvider config={wagmiConfig} reconnectOnMount={!throughPicker}>
      {children}
    </WagmiProvider>
  );
}
