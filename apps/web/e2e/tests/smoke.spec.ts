import { privateKeyToAddress } from "viem/accounts";

import { shortenAddress } from "@/utils/address";

import { MOCK_ACCOUNTS, type MockAccountName } from "@/lib/web3/mock-account";

import { expect, test } from "../fixtures";
import { ACCOUNT_PKEYS } from "../utils/accounts";

test("the landing loads, links to create, and a mock account connects", async ({ page, wallet }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: /Turn sign-ups into guests/ })).toBeVisible();
  await expect(page.getByTestId("home-create")).toHaveAttribute("href", "/organise/new");
  // no public events: a visitor without a wallet sees none
  await expect(page.getByText(/Connect the wallet you created your events with/)).toBeVisible();
  await expect(page.getByTestId("home-event")).toHaveCount(0);
  // the header offers Connect wallet beside GitHub while no wallet is connected
  const headerConnect = page.getByRole("banner").getByRole("button", { name: "Connect wallet", exact: true });
  await expect(headerConnect).toBeVisible();

  // alice deployed the suite's event, so it shows as her own record once she connects
  await wallet.connect("alice");
  await expect(page.getByText(shortenAddress(MOCK_ACCOUNTS.alice))).toBeVisible();
  await expect(page.getByTestId("home-event")).not.toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Events you organised" })).toBeVisible();
  await expect(headerConnect).toHaveCount(0);

  // the header chip opens a menu that disconnects
  await page.getByTestId("wallet-chip").click();
  await page.getByTestId("disconnect").click();
  await expect(page.getByTestId("wallet-chip")).toHaveCount(0);
  await expect(page.getByTestId("home-event")).toHaveCount(0);
});

test("account keys and addresses have not drifted apart", () => {
  for (const [name, privateKey] of Object.entries(ACCOUNT_PKEYS)) {
    expect(privateKeyToAddress(privateKey)).toBe(MOCK_ACCOUNTS[name as MockAccountName]);
  }
});

test("a wallet with no events is asked to create one", async ({ page, wallet }) => {
  await page.goto("/");
  await wallet.connect("0x000000000000000000000000000000000000dEaD");
  const empty = page.getByTestId("home-no-events");
  await expect(empty).toContainText("No events created from this wallet yet.");
  await expect(empty.getByRole("link", { name: "Create an event" })).toHaveAttribute("href", "/organise/new");
  // a test wallet does not survive a reload: connect it again on Manage your events
  await page.goto("/organise");
  await wallet.connect("0x000000000000000000000000000000000000dEaD");
  const mine = page.getByTestId("wallet-events");
  await expect(mine).toContainText("No events created from this wallet yet.");
  await expect(mine.getByRole("link", { name: "Create an event" })).toHaveAttribute("href", "/organise/new");
});
