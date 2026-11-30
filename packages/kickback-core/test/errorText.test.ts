import { presenceEventAbi } from "@kickback/contracts";
import { encodeErrorResult, InvalidInputRpcError } from "viem";
import { describe, expect, it } from "vitest";

import { errorText } from "../src/errorText";

describe("errorText", () => {
  const wrong = encodeErrorResult({ abi: presenceEventAbi, errorName: "WrongAmount", args: [25n, 24n] });
  it("names a token deposit's refusal without ETH amounts", () => {
    expect(errorText(wrong, undefined, { tokenDeposit: true })).toBe(
      "The token delivered less than the deposit (it keeps a fee on transfers). Nothing was sent.",
    );
    expect(errorText(wrong)).toContain("ETH");
  });

  it("says a wallet is short of ETH whatever the node's wording", () => {
    const hardhat = new InvalidInputRpcError(
      new Error(
        "Sender doesn't have enough funds to send tx. The max upfront cost is: 1 and the sender's balance is: 0.",
      ),
    );
    expect(errorText(hardhat)).toBe("This wallet does not have enough ETH for this (amount plus network fee).");
  });
});
