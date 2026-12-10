import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { writeExport } from "../../model/lumaBook";
import { LumaMatch } from "../LumaMatch";

const EVENT = "0xd5c6A73c05FA431c748781DaBAA99Fe2590d677D";
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const A = "0x02459459716683608130dca53f9E0Bf471C0B59C";
const B = "0x259a1084C2043a7B3b5b288596E05C41b8EFa5d6";

function show(unchecked: boolean) {
  writeExport(EVENT, OWNER, {
    name: "guests.csv",
    text: [
      "name,email,approval_status,eth_address",
      `Al,al@x.io,pending_approval,${A}`,
      `Bo,bo@x.io,pending_approval,${B}`,
    ].join("\n"),
    at: Date.now(),
  });
  render(
    <LumaMatch
      contract={EVENT}
      owner={OWNER}
      booked={[A]}
      statuses={new Map([[A.toLowerCase(), 1]])}
      unchecked={unchecked}
    />,
  );
}

afterEach(() => {
  localStorage.clear();
});

describe("Match all Luma requests", () => {
  it("asks to decline a pending request with no deposit", () => {
    show(false);
    expect(screen.queryByTestId("luma-unchecked")).toBeNull();
    expect(screen.getByTestId("luma-summary")).toHaveTextContent("1 pending request has no deposit: decline it");
    const bo = screen.getAllByTestId("luma-row").find((r) => r.textContent?.includes("Bo"))!;
    expect(within(bo).getByText("No deposit")).toBeInTheDocument();
  });

  it("never says 'no deposit' when the latest read of the deposits failed", () => {
    show(true);
    expect(screen.getByTestId("luma-unchecked")).toHaveTextContent("Could not check the latest deposits.");
    expect(screen.getByTestId("luma-summary")).not.toHaveTextContent("decline");
    const bo = screen.getAllByTestId("luma-row").find((r) => r.textContent?.includes("Bo"))!;
    expect(within(bo).getByText("Could not check")).toBeInTheDocument();
    expect(bo).not.toHaveTextContent("No deposit");
    // a deposit the last read found still counts
    const al = screen.getAllByTestId("luma-row").find((r) => r.textContent?.includes("Al"))!;
    expect(within(al).getByText("Deposit found")).toBeInTheDocument();
  });

  it("flags a guest who deposited but was declined on Luma, while they can still be refunded", () => {
    for (const canTurnAway of [true, false]) {
      writeExport(EVENT, OWNER, {
        name: "guests.csv",
        text: ["name,email,approval_status,eth_address", `Al,al@x.io,declined,${A}`].join("\n"),
        at: Date.now(),
      });
      const { unmount } = render(
        <LumaMatch
          contract={EVENT}
          owner={OWNER}
          booked={[A]}
          statuses={new Map([[A.toLowerCase(), 1]])}
          canTurnAway={canTurnAway}
        />,
      );
      const summary = screen.getByTestId("luma-summary");
      expect(summary).toHaveTextContent("1 declined request has a deposit");
      expect(summary).toHaveTextContent(
        canTurnAway ? "turn the guest away" : "add them to the attendance list after the event",
      );
      const al = screen.getAllByTestId("luma-row").find((r) => r.textContent?.includes("Al"))!;
      expect(within(al).getByText("Deposit, but declined on Luma")).toBeInTheDocument();
      unmount();
      localStorage.clear();
    }
  });
});
