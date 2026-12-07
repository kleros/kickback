import { presenceEventAbi, presenceFactoryAbi } from "@kickback/contracts";
import { eventConfig } from "@kickback/contracts/protocol";
import { parseEther, parseEventLogs, zeroAddress, type Address } from "viem";

import { MOCK_ACCOUNTS } from "@/lib/web3/mock-account";

import { LOCAL_PROTOCOL } from "@/config/protocol";

import { expect, test, type HardhatClient } from "../fixtures";

const ALICE = MOCK_ACCOUNTS.alice;
const JACK: Address = "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720";
const ELSEWHERE: Address = "0x00000000000000000000000000000000000DA7E1";
// a wallet that refuses every payment: its code reverts
const REVERT_CODE = "0x60006000fd" as const;
const DEPOSIT = parseEther("0.01");

async function write(
  hardhat: HardhatClient,
  from: Address,
  address: Address,
  abi: typeof presenceEventAbi | typeof presenceFactoryAbi,
  functionName: string,
  args: readonly unknown[],
  value = 0n,
) {
  const hash = await hardhat.writeContract({
    address,
    abi,
    functionName,
    args,
    account: from,
    value,
    chain: hardhat.chain,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- one helper for both contracts' calls
  } as any);
  const receipt = await hardhat.waitForTransactionReceipt({ hash });
  expect(receipt.status).toBe("success");
  return receipt;
}

/** A turned-away guest whose wallet refused the refund sends it to another address they own. */
test("a refund this wallet refused can be sent to another address", async ({ page, wallet, hardhat }) => {
  const now = Number((await hardhat.getBlock()).timestamp);
  const config = eventConfig(
    {
      name: "Refused refund",
      url: "https://luma.com/refusedrefund",
      depositAmount: DEPOSIT,
      eventStart: now + 3 * 3600,
      eventEnd: now + 4 * 3600,
      claimDeadline: now + 4 * 3600 + 8 * 86_400,
      capacity: 0,
    },
    now,
  );
  const created = await write(hardhat, ALICE, LOCAL_PROTOCOL.factory, presenceFactoryAbi, "createEvent", [config]);
  const [log] = parseEventLogs({ abi: presenceFactoryAbi, eventName: "EventCreated", logs: created.logs });
  const event = log!.args.eventContract;
  await write(hardhat, JACK, event, presenceEventAbi, "deposit", [], DEPOSIT);
  // Jack's wallet refuses the refund the turn-away sends: it is kept for him
  await hardhat.setCode({ address: JACK, bytecode: REVERT_CODE });
  await write(hardhat, ALICE, event, presenceEventAbi, "reject", [[JACK]]);
  // a contract wallet sends through its own relayer; here the account sends again as a plain wallet
  await hardhat.setCode({ address: JACK, bytecode: "0x" });

  await page.goto(`/event/${event}`);
  await wallet.connect(JACK);
  const ticket = page.getByTestId("ticket");
  await expect(ticket).toContainText("Your wallet refused the refund");
  await ticket.getByRole("button", { name: "Send it to another address" }).click();
  const dialog = page.getByRole("dialog");
  const field = dialog.getByLabel("Address to send it to");
  // never the zero address, the event itself or the refusing wallet
  for (const bad of [zeroAddress, event, JACK]) {
    await field.fill(bad);
    await field.blur();
    await expect(dialog.getByRole("button", { name: "Next" })).toBeDisabled();
  }
  await field.fill(ELSEWHERE);
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByTestId("redirect-to")).toHaveText(ELSEWHERE);
  await dialog.getByRole("button", { name: "Claim to this address" }).click();
  await expect.poll(() => hardhat.getBalance({ address: ELSEWHERE }), { timeout: 60_000 }).toBe(DEPOSIT);
  const [left] = await hardhat.readContract({
    address: event,
    abi: presenceEventAbi,
    functionName: "claimable",
    args: [JACK],
  });
  expect(left).toBe(0n);
});
