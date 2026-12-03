"use client";

import { useEffect, useState } from "react";

import { getConnectorClient } from "@wagmi/core";
import { addChain } from "viem/actions";
import { useAccount, useSwitchChain } from "wagmi";

import { GradientButton } from "@/components/ui/GradientButton";

import { isUnknownChain, switchErrorText } from "@/lib/web3/chainErrors";
import { connectWallet } from "@/lib/web3/connect";
import { openPicker, preloadPickerOnIntent, usePickerFailed, usePickerOpen } from "@/lib/web3/picker";
import { wagmiConfig } from "@/lib/web3/wagmi";

import { DEFAULT_CHAIN, DEFAULT_CHAIN_ID } from "@/config/chains";

/**
 * Connect, or switch to the app's chain: whichever the wallet needs next. The header shows the address. `quiet` leaves
 * out the line under the button that says the wallet list did not load (no room for it in the header).
 */
export function ConnectWallet({
  text = "Connect wallet",
  className,
  quiet = false,
}: {
  text?: string;
  className?: string;
  quiet?: boolean;
}) {
  const { address, isConnected, chainId, status } = useAccount();
  const isOpen = usePickerOpen();
  const pickerFailed = usePickerFailed();
  const { switchChain, switchChainAsync, isPending, error, reset } = useSwitchChain();
  const [addFailed, setAddFailed] = useState(false);
  // the add-chain prompt is open in the wallet: a second request would be refused as "already pending"
  const [adding, setAdding] = useState(false);
  // an old answer belongs to the wallet and network it was given on
  useEffect(() => {
    reset();
    setAddFailed(false);
  }, [address, chainId, reset]);

  if (isConnected && address) {
    if (chainId !== DEFAULT_CHAIN_ID) {
      // a wallet that answered 4902 (unknown chain, usually over WalletConnect): add it, then switch (wagmi adds it for
      // injected wallets); any other failed switch is said as such, since adding the chain would not help
      const unknown = !!error && isUnknownChain(error);
      return (
        <>
          <GradientButton
            className={className}
            isPending={isPending || adding}
            glyph={isPending || adding ? "ring" : undefined}
            onPress={() => {
              if (unknown) {
                if (adding) return;
                setAdding(true);
                setAddFailed(false);
                void getConnectorClient(wagmiConfig)
                  .then((client) => addChain(client, { chain: DEFAULT_CHAIN }))
                  .then(() => switchChainAsync({ chainId: DEFAULT_CHAIN_ID }))
                  .then(() => reset())
                  .catch(() => setAddFailed(true))
                  .finally(() => setAdding(false));
                return;
              }
              setAddFailed(false);
              reset();
              switchChain({ chainId: DEFAULT_CHAIN_ID });
            }}
          >
            {unknown ? `Add ${DEFAULT_CHAIN.name} to your wallet` : `Switch to ${DEFAULT_CHAIN.name}`}
          </GradientButton>
          {(addFailed || (error && !unknown)) && (
            <p className="og-err" role="alert">
              {addFailed
                ? `Your wallet did not add ${DEFAULT_CHAIN.name}. Try again.`
                : switchErrorText(error, DEFAULT_CHAIN.name)}
            </p>
          )}
        </>
      );
    }
    return null;
  }

  const connecting = status === "connecting";
  return (
    <>
      <GradientButton
        className={className}
        isDisabled={isOpen || connecting || status === "reconnecting"}
        isPending={connecting}
        glyph={connecting ? "ring" : undefined}
        // a press is likely: start loading the picker now, so it opens sooner
        onPressStart={preloadPickerOnIntent}
        onFocus={preloadPickerOnIntent}
        onPress={() => void connectWallet(openPicker)}
      >
        {text}
      </GradientButton>
      {pickerFailed && !isOpen && !quiet && (
        <p className="og-err" role="alert" data-testid="picker-failed">
          Could not open the wallet list. Try again.
        </p>
      )}
    </>
  );
}
