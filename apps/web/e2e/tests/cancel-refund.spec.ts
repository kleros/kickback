import { presenceEventAbi, presenceFactoryAbi } from "@kickback/contracts";
import { eventConfig } from "@kickback/contracts/protocol";
import { parseEther, parseEventLogs, type Address } from "viem";

import { MOCK_ACCOUNTS } from "@/lib/web3/mock-account";

import { LOCAL_PROTOCOL } from "@/config/protocol";

import { expect, test } from "../fixtures";

const ALICE = MOCK_ACCOUNTS.alice;
// Hardhat's unlocked accounts #7 and #8: guests used by no other test
const GUESTS: Address[] = ["0x14dC79964da2C08b23698B3D3cc7Ca32193d9955", "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f"];
const DEPOSIT = parseEther("0.01");

/** Her rule: cancelling gives every guest their deposit back at once, checked in or not. */
test("cancelling an event sends every deposit back", async ({ page, wallet, hardhat }) => {
  const now = Number((await hardhat.getBlock()).timestamp);
  const config = eventConfig(
    {
      name: "Called off",
      url: "https://luma.com/calledoff",
      depositAmount: DEPOSIT,
      eventStart: now + 3 * 3600,
      eventEnd: now + 4 * 3600,
      claimDeadline: now + 4 * 3600 + 8 * 86_400,
      capacity: 0,
    },
    now,
  );
  const send = async (
    from: Address,
    address: Address,
    abi: unknown,
    functionName: string,
    args: unknown[],
    value = 0n,
  ) => {
    const hash = await hardhat.writeContract({
      address,
      abi,
      functionName,
      args,
      account: from,
      value,
      chain: hardhat.chain,
    } as unknown as Parameters<typeof hardhat.writeContract>[0]);
    return hardhat.waitForTransactionReceipt({ hash });
  };
  const created = await send(ALICE, LOCAL_PROTOCOL.factory, presenceFactoryAbi, "createEvent", [config]);
  const [log] = parseEventLogs({ abi: presenceFactoryAbi, eventName: "EventCreated", logs: created.logs });
  const event = log!.args.eventContract;
  const before: bigint[] = [];
  for (const guest of GUESTS) {
    await send(guest, event, presenceEventAbi, "deposit", [], DEPOSIT);
    before.push(await hardhat.getBalance({ address: guest }));
  }

  await page.goto(`/organise/${event}`);
  await wallet.connect("alice");
  const danger = page.getByTestId("danger-zone");
  await expect(danger).toContainText("Every guest gets their full deposit back, checked in or not");
  await danger.getByRole("button", { name: "Cancel the event" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type CANCEL to confirm").fill("CANCEL");
  await dialog.getByRole("button", { name: "Cancel the event" }).click();
  // the refunds follow the cancel without another press: each guest gets their deposit back
  for (const [i, guest] of GUESTS.entries())
    await expect.poll(() => hardhat.getBalance({ address: guest }), { timeout: 60_000 }).toBe(before[i]! + DEPOSIT);
  await expect(page.getByText(/Every deposit was sent back \(2 guests\)/)).toBeVisible({ timeout: 20_000 });
});
