import { presenceEventAbi } from "@kickback/contracts";
import { encodeErrorResult } from "viem";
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
});
