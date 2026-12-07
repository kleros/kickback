import { presenceEventAbi } from "@kickback/contracts";
import { decodeFunctionData, getAddress, zeroAddress, type Address, type PublicClient } from "viem";
import { describe, expect, it, vi } from "vitest";

import { claimAmount, prepareGuestMoney, redirectProblem, withdrawRequest } from "../guestMoney";

const EVENT: Address = "0x1111111111111111111111111111111111111111";
const WALLET: Address = "0x2222222222222222222222222222222222222222";
const TOKEN: Address = "0x3333333333333333333333333333333333333333";
// EIP-55's own example: its capital letters are the checksum
const OTHER = getAddress("0x52908400098527886e0f7030069857d2e4169ee7");

const withdrawTo = (data: `0x${string}`) => {
  const call = decodeFunctionData({ abi: presenceEventAbi, data });
  expect(call.functionName).toBe("withdraw");
  return (call.args as readonly Address[])[0];
};

/** A chain that answers claimable(account) with what that account is owed, and records every read. */
function chain(owed: Record<string, readonly [bigint, bigint]>) {
  const readContract = vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
    if (functionName !== "claimable") throw new Error(`unexpected read ${functionName}`);
    return owed[(args![0] as string).toLowerCase()] ?? [0n, 0n];
  });
  return { readContract, client: { readContract } as unknown as PublicClient };
}

describe("redirectProblem: the address typed to receive a refused payment", () => {
  it("accepts another full, correctly written address (spaces around it are ignored)", () => {
    expect(redirectProblem(OTHER, EVENT, WALLET)).toBeNull();
    expect(redirectProblem(`  ${OTHER}\n`, EVENT, WALLET)).toBeNull();
    // all lower case has no checksum to check
    expect(redirectProblem(OTHER.toLowerCase(), EVENT, WALLET)).toBeNull();
  });

  it("asks for an address when nothing is typed", () => {
    expect(redirectProblem("", EVENT, WALLET)).toBe("Paste the address to send it to.");
    expect(redirectProblem("   ", EVENT, WALLET)).toBe("Paste the address to send it to.");
  });

  it("refuses a cut or malformed address", () => {
    const full = "Paste a full address: 0x followed by 40 characters.";
    expect(redirectProblem(OTHER.slice(0, -1), EVENT, WALLET)).toBe(full);
    expect(redirectProblem(OTHER.slice(2), EVENT, WALLET)).toBe(full);
    expect(redirectProblem(`${OTHER}0`, EVENT, WALLET)).toBe(full);
    expect(redirectProblem("vitalik.eth", EVENT, WALLET)).toBe(full);
  });

  it("refuses an address whose capital letters do not match its checksum (a typo)", () => {
    // one capital letter typed small
    const typo = OTHER.replace(/[A-F]/, (c) => c.toLowerCase());
    expect(typo).not.toBe(OTHER);
    expect(redirectProblem(typo, EVENT, WALLET)).toMatch(/typo/);
  });

  it("refuses the zero address, the event itself and the wallet that refuses the payment", () => {
    expect(redirectProblem(zeroAddress, EVENT, WALLET)).toMatch(/zero address/);
    expect(redirectProblem(EVENT, EVENT, WALLET)).toMatch(/event's own contract/);
    expect(redirectProblem(WALLET, EVENT, WALLET)).toMatch(/refuses the payment/);
    // whatever its case
    expect(redirectProblem(OTHER.toLowerCase(), EVENT, OTHER)).toMatch(/refuses the payment/);
  });
});

describe("withdrawRequest", () => {
  it("withdraws to the wallet itself by default, and to the named address when there is one", () => {
    const own = withdrawRequest(EVENT, WALLET);
    expect(own.to).toBe(EVENT);
    expect(own.value).toBe(0n);
    expect(withdrawTo(own.data)).toBe(WALLET);
    const redirected = withdrawRequest(EVENT, WALLET, OTHER);
    expect(redirected.to).toBe(EVENT);
    expect(redirected.value).toBe(0n);
    expect(withdrawTo(redirected.data)).toBe(OTHER);
  });
});

describe("prepareGuestMoney: a claim or withdrawal sent to another address", () => {
  it("re-reads only the connected wallet's own balance, then withdraws it to the other address", async () => {
    const { client, readContract } = chain({ [WALLET.toLowerCase()]: [5n, 0n], [OTHER.toLowerCase()]: [99n, 0n] });
    for (const action of ["claim", "withdraw"] as const) {
      const req = await prepareGuestMoney(client, EVENT, WALLET, action, 5n, undefined, undefined, OTHER);
      expect(req.to).toBe(EVENT);
      expect(req.value).toBe(0n);
      expect(withdrawTo(req.data)).toBe(OTHER);
    }
    // withdraw(to) pays what the sender is owed: the other address's own balance is never read or shown
    expect(readContract).toHaveBeenCalledTimes(2);
    for (const [call] of readContract.mock.calls) {
      expect(call.functionName).toBe("claimable");
      expect(call.args).toEqual([WALLET]);
    }
  });

  it("stops before the wallet prompt when the amount changed since the card was drawn", async () => {
    const { client } = chain({ [WALLET.toLowerCase()]: [4n, 0n] });
    await expect(prepareGuestMoney(client, EVENT, WALLET, "claim", 5n, undefined, undefined, OTHER)).rejects.toThrow(
      "The amount changed. Try again.",
    );
  });

  it("checks the address again before the wallet prompt, and says nothing was sent", async () => {
    const { client } = chain({ [WALLET.toLowerCase()]: [5n, 0n] });
    for (const [to, problem] of [
      [WALLET, /refuses the payment\. .*Nothing was sent\.$/],
      [EVENT, /event's own contract\. .*Nothing was sent\.$/],
      [zeroAddress, /zero address.*Nothing was sent\.$/],
    ] as const) {
      await expect(prepareGuestMoney(client, EVENT, WALLET, "withdraw", 5n, undefined, undefined, to)).rejects.toThrow(
        problem,
      );
    }
  });

  it("without another address, withdraws to the wallet itself", async () => {
    const { client } = chain({ [WALLET.toLowerCase()]: [5n, 2n] });
    // an ETH event: the deposit money and the challenge money together
    const req = await prepareGuestMoney(client, EVENT, WALLET, "claim", 7n);
    expect(withdrawTo(req.data)).toBe(WALLET);
  });

  it("in a token event, compares the asset first, else the challenge ETH, with the card", async () => {
    expect(claimAmount(5n, 2n, TOKEN)).toBe(5n);
    expect(claimAmount(0n, 2n, TOKEN)).toBe(2n);
    expect(claimAmount(5n, 2n, undefined)).toBe(7n);
    const { client } = chain({ [WALLET.toLowerCase()]: [5n, 2n] });
    const req = await prepareGuestMoney(client, EVENT, WALLET, "withdraw", 5n, TOKEN, undefined, OTHER);
    expect(withdrawTo(req.data)).toBe(OTHER);
    await expect(prepareGuestMoney(client, EVENT, WALLET, "withdraw", 7n, TOKEN, undefined, OTHER)).rejects.toThrow(
      "The amount changed. Try again.",
    );
  });
});
