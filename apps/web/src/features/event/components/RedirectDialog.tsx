"use client";

import { useEffect, useId, useState } from "react";

import { getAddress, type Address } from "viem";

import { Dialog } from "@/components/ui/Dialog";
import { GradientButton } from "@/components/ui/GradientButton";

import { redirectProblem } from "../operations/guestMoney";

export interface RedirectDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** "Ready to claim" pays a claim; a refund or a cancelled event's deposit is a withdrawal. */
  action: "claim" | "withdraw";
  /** The card's amount and unit: "≈3.428571", "ETH". */
  amount: string;
  unit: string;
  contract: Address;
  wallet: Address;
  busy: boolean;
  onSend: (to: Address) => void;
}

/**
 * Sends the money waiting for a wallet that refuses payments to another address the guest owns: type the address,
 * then confirm it in full with the amount. Payments cannot be undone, so the confirm step repeats both.
 */
export function RedirectDialog({
  isOpen,
  onClose,
  action,
  amount,
  unit,
  contract,
  wallet,
  busy,
  onSend,
}: RedirectDialogProps) {
  const [typed, setTyped] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [touched, setTouched] = useState(false);
  const fieldId = useId();
  const problemId = useId();
  useEffect(() => {
    if (!isOpen) {
      setTyped("");
      setConfirming(false);
      setTouched(false);
    }
  }, [isOpen]);
  const problem = redirectProblem(typed, contract, wallet);
  const to = problem ? undefined : getAddress(typed.trim());
  const what = action === "claim" ? "Claim" : "Withdraw";

  return (
    <Dialog
      isOpen={isOpen}
      isBusy={busy}
      title="Send it to another address"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <form
        className="flex flex-col gap-4"
        data-testid="redirect"
        onSubmit={(e) => {
          e.preventDefault();
          if (!to || busy) {
            setTouched(true);
            return;
          }
          if (!confirming) setConfirming(true);
          else onSend(to);
        }}
      >
        <p className="og-note">
          Your wallet does not accept this payment. Send the {amount} {unit} to another address you own instead.
        </p>
        {!confirming ? (
          <label className="og-field" htmlFor={fieldId}>
            <span className="og-label">Address to send it to</span>
            <input
              id={fieldId}
              className="og-input is-mono"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              inputMode="text"
              placeholder="0x…"
              value={typed}
              disabled={busy}
              aria-invalid={touched && !!problem ? true : undefined}
              aria-describedby={touched && problem ? problemId : undefined}
              onChange={(e) => setTyped(e.currentTarget.value)}
              onBlur={() => setTouched(true)}
            />
            {touched && problem && typed.trim() !== "" && (
              <span className="og-note" data-tone="err" id={problemId}>
                {problem}
              </span>
            )}
          </label>
        ) : (
          <div className="flex flex-col gap-1" data-testid="redirect-confirm">
            <span className="og-label">Sending</span>
            <span>
              {amount} {unit}
            </span>
            <span className="og-label">To</span>
            <span className="og-mono break-all" data-testid="redirect-to">
              {to}
            </span>
          </div>
        )}
        <p className="og-note" data-tone="warn">
          Payments cannot be undone. Use an address you control that can receive {unit}.
        </p>
        <div className="og-actions justify-end">
          {confirming && (
            <GradientButton className="is-quiet" isDisabled={busy} onPress={() => setConfirming(false)}>
              Change the address
            </GradientButton>
          )}
          <GradientButton type="submit" isDisabled={!to || busy} isPending={busy} glyph={busy ? "arc" : undefined}>
            {busy ? "Confirm in your wallet" : confirming ? `${what} to this address` : "Next"}
          </GradientButton>
        </div>
      </form>
    </Dialog>
  );
}
