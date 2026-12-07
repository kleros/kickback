import { presenceEventAbi, presenceFactoryAbi } from "@kickback/contracts";
import { eventConfig } from "@kickback/contracts/protocol";
import type { Page } from "@playwright/test";
import { parseEther, parseEventLogs, type Address } from "viem";

import { MOCK_ACCOUNTS } from "@/lib/web3/mock-account";

import { LOCAL_PROTOCOL } from "@/config/protocol";

import { expect, test, type HardhatClient } from "../fixtures";

/** Hardhat's account #11: funded and unlocked on the node, and used by no other spec. */
const GUEST: Address = "0x71bE63f3384f5fb98995898A86B02Fb2426c5788";
const DEPOSIT = parseEther("0.01");

/** A marker only the wallet picker's code (AppKit's modal) contains. */
const PICKER_MARKER = "w3m-modal";

/** A fresh event of the organiser's (alice), open for deposits, so the suite's own event keeps its state. */
async function createEvent(hardhat: HardhatClient) {
  const now = Number((await hardhat.getBlock()).timestamp);
  const config = eventConfig(
    {
      name: "Walk-in",
      url: "https://luma.com/walkin",
      depositAmount: DEPOSIT,
      eventStart: now + 3 * 3600,
      eventEnd: now + 4 * 3600,
      claimDeadline: now + 4 * 3600 + 8 * 86_400,
      capacity: 0,
    },
    now,
  );
  const hash = await hardhat.writeContract({
    address: LOCAL_PROTOCOL.factory,
    abi: presenceFactoryAbi,
    functionName: "createEvent",
    args: [config],
    account: MOCK_ACCOUNTS.alice,
    chain: hardhat.chain,
  });
  const receipt = await hardhat.waitForTransactionReceipt({ hash });
  const [log] = parseEventLogs({ abi: presenceFactoryAbi, eventName: "EventCreated", logs: receipt.logs });
  return log!.args.eventContract;
}

/** The app's own scripts this page has loaded, and which of them are the wallet picker's. */
function trackScripts(page: Page) {
  const bodies: Promise<string>[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === new URL(page.url() || response.url()).origin && url.pathname.endsWith(".js"))
      bodies.push(response.text().catch(() => ""));
  });
  return {
    picker: async () => (await Promise.all(bodies)).filter((body) => body.includes(PICKER_MARKER)).length,
  };
}

test.describe("the wallet picker loads only when it is needed", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
  });

  test("the guest page is usable without the picker's code, and a deposit goes through", async ({
    page,
    wallet,
    hardhat,
  }) => {
    const event = await createEvent(hardhat);
    // hold back the load the page starts by itself when the browser is idle, so the first load is what is checked
    await page.addInitScript(() => {
      window.requestIdleCallback = (() => 0) as unknown as typeof window.requestIdleCallback;
    });
    const scripts = trackScripts(page);

    await page.goto(`/event/${event}`);
    const ticket = page.getByTestId("ticket");
    const connect = ticket.getByRole("button", { name: "Connect wallet", exact: true });
    await expect(connect).toBeEnabled();
    await page.waitForLoadState("load");
    await page.waitForTimeout(1_000);
    expect(await scripts.picker(), "the picker's code in the first load").toBe(0);

    // reaching for Connect starts loading the picker
    await connect.focus();
    await expect.poll(() => scripts.picker(), { timeout: 30_000 }).toBeGreaterThan(0);

    await wallet.connect(GUEST);
    await ticket.getByRole("button", { name: /deposit/i }).click();
    await expect(page.getByTestId("receipt-tx")).toBeVisible({ timeout: 60_000 });
    // booked on chain: status 1 is a live deposit
    const status = await hardhat.readContract({
      address: event,
      abi: presenceEventAbi,
      functionName: "status",
      args: [GUEST],
    });
    expect(Number(status)).toBe(1);
  });

  test("with nothing pressed, the picker loads once the page is idle", async ({ page, hardhat }) => {
    const event = await createEvent(hardhat);
    const scripts = trackScripts(page);
    await page.goto(`/event/${event}`);
    await expect(page.getByTestId("ticket").getByRole("button", { name: "Connect wallet", exact: true })).toBeEnabled();
    await expect.poll(() => scripts.picker(), { timeout: 30_000 }).toBeGreaterThan(0);
  });

  test("the picker opens from Connect wallet", async ({ page, hardhat }) => {
    const event = await createEvent(hardhat);
    await page.addInitScript(() => {
      window.requestIdleCallback = (() => 0) as unknown as typeof window.requestIdleCallback;
    });
    await page.goto(`/event/${event}`);
    await page.getByTestId("ticket").getByRole("button", { name: "Connect wallet", exact: true }).click();
    await expect(page.locator("w3m-modal")).toBeAttached({ timeout: 30_000 });
    await expect
      .poll(() => page.locator("w3m-modal").evaluate((m) => m.hasAttribute("open") || !!m.shadowRoot))
      .toBe(true);
  });
});

/** Inside a wallet app's browser on a phone, the wallet connects in one tap, with no picker at all. */
test.describe("a wallet in this browser", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  });

  test("connects without waiting for the picker, even when its code cannot load", async ({ page, hardhat }) => {
    const event = await createEvent(hardhat);
    await page.setViewportSize({ width: 390, height: 844 });
    // the picker's download fails, as on a dropped connection: the wallet in this browser must not need it
    let refused = 0;
    await page.route(/\/_next\/static\/chunks\/.*\.js$/, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (body.includes(PICKER_MARKER)) {
        refused += 1;
        return route.abort();
      }
      return route.fulfill({ response, body });
    });
    await page.addInitScript((account) => {
      let accounts: string[] = [];
      const listeners: Record<string, ((...a: unknown[]) => void)[]> = {};
      (window as unknown as { ethereum: unknown }).ethereum = {
        isMetaMask: true,
        request: async ({ method }: { method: string }) => {
          if (method === "eth_requestAccounts") {
            accounts = [account];
            (listeners.accountsChanged ?? []).forEach((f) => f(accounts));
            return accounts;
          }
          if (method === "eth_accounts") return accounts;
          if (method === "eth_chainId") return "0x7a69";
          if (method === "net_version") return "31337";
          if (method === "wallet_switchEthereumChain") return null;
          if (method === "wallet_requestPermissions") return [{ parentCapability: "eth_accounts" }];
          throw new Error(`unsupported ${method}`);
        },
        on: (event: string, f: (...a: unknown[]) => void) => {
          (listeners[event] ??= []).push(f);
        },
        removeListener: () => {},
      };
    }, GUEST);

    await page.goto(`/event/${event}`);
    const ticket = page.getByTestId("ticket");
    await ticket.getByRole("button", { name: "Connect wallet", exact: true }).click();
    await expect(page.getByTestId("wallet-chip")).toBeVisible({ timeout: 15_000 });
    await expect(ticket.getByRole("button", { name: /deposit/i })).toBeEnabled();
    // the press connected straight to the wallet: the picker's code was never asked for (no download on phone data)
    await page.waitForTimeout(1_000);
    expect(refused, "picker downloads asked for").toBe(0);
  });
});

/** A guest whose last session was a WalletConnect one: only the picker can restore it, so it loads at once. */
test.describe("a saved WalletConnect session", () => {
  test("shows the wallet being restored while the picker loads, and asks for the picker at mount", async ({
    page,
    context,
    hardhat,
    baseURL,
  }) => {
    const event = await createEvent(hardhat);
    // the cookie wagmi writes for a WalletConnect connection (wagmi rewrites it as the page loads)
    const store = {
      state: {
        connections: {
          __type: "Map",
          value: [
            [
              "wcuid",
              {
                accounts: [GUEST],
                chainId: 31337,
                connector: { id: "walletConnect", name: "WalletConnect", type: "walletConnect", uid: "wcuid" },
              },
            ],
          ],
        },
        chainId: 31337,
        current: "wcuid",
      },
      version: 3,
    };
    await context.addCookies([{ name: "wagmi.store", value: JSON.stringify(store), url: baseURL! }]);
    // the browser never turns idle: a picker request can only come from the restore at mount
    await page.addInitScript(() => {
      window.requestIdleCallback = (() => 0) as unknown as typeof window.requestIdleCallback;
    });
    let requested = false;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/_next\/static\/chunks\/.*\.js$/, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (body.includes(PICKER_MARKER)) {
        requested = true;
        await held;
      }
      return route.fulfill({ response, body });
    });

    await page.goto(`/event/${event}`);
    const ticket = page.getByTestId("ticket");
    const checking = ticket.getByRole("button", { name: "Checking your wallet", exact: true });
    await expect(checking).toBeVisible({ timeout: 30_000 });
    await expect(checking).toBeDisabled();
    await expect.poll(() => requested, { timeout: 15_000 }).toBe(true);
    // still held back: the card keeps showing the restore, never an enabled Connect
    await page.waitForTimeout(2_000);
    await expect(checking).toBeVisible();
    await expect(ticket.getByRole("button", { name: "Connect wallet", exact: true })).toHaveCount(0);

    release();
    // the session is not live on any relay here, so once the picker has had its try Connect comes back
    await expect(ticket.getByRole("button", { name: "Connect wallet", exact: true })).toBeEnabled({ timeout: 40_000 });
  });
});
