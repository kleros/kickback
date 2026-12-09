import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Address } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GuestCheck } from "../GuestCheck";

const client = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("wagmi", () => ({ usePublicClient: () => client.current }));
vi.mock("@/config/protocol", () => ({ PROTOCOL: null }));
vi.mock("../../hooks/useOrganiserEvent", () => ({ organiserKey: (a: string) => ["organise", a] }));

const EVENT: Address = "0xd5c6A73c05FA431c748781DaBAA99Fe2590d677D";
const WALK_IN: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

function check(wallet: string, guests: { wallet: Address; status: number }[] = []) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GuestCheck contract={EVENT} guests={guests.map((g) => ({ ...g, attended: false }))} nameOf={() => undefined} />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByTestId("guest-check-input"), { target: { value: wallet } });
}

const title = () => screen.getByTestId("guest-check-result").querySelector(".og-verdict-title")?.textContent;

afterEach(() => {
  client.current = undefined;
});

describe("Check a guest: a wallet whose live read fails", () => {
  it("says the check failed, never 'no deposit', for a wallet not on the list yet", async () => {
    client.current = { readContract: vi.fn().mockRejectedValue(new Error("HTTP request failed")) };
    check(WALK_IN);
    await waitFor(() => expect(title()).toBe("Could not check: try again"));
    expect(screen.getByTestId("guest-check-result")).not.toHaveTextContent("No deposit");
  });

  it("says the check failed when there is no network to read from", async () => {
    check(WALK_IN);
    await waitFor(() => expect(title()).toBe("Could not check: try again"));
  });

  it("still finds a deposit the list already shows", async () => {
    client.current = { readContract: vi.fn().mockRejectedValue(new Error("HTTP request failed")) };
    check(WALK_IN, [{ wallet: WALK_IN, status: 1 }]);
    await waitFor(() => expect(title()).toBe("Deposit found: approve"));
  });

  it("says 'no deposit' when the read answers that the wallet did not deposit", async () => {
    client.current = { readContract: vi.fn().mockResolvedValue(0) };
    check(WALK_IN);
    await waitFor(() => expect(title()).toBe("No deposit: do not approve"));
  });

  it("for a wallet check (not a pasted link), says how to turn a declined guest away", async () => {
    client.current = { readContract: vi.fn().mockResolvedValue(1) };
    check(WALK_IN, [{ wallet: WALK_IN, status: 1 }]);
    await waitFor(() => expect(title()).toBe("Deposit found: approve"));
    expect(screen.getByTestId("guest-check-result")).toHaveTextContent("turn them away in All deposits");
  });
});
