import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addNames, forgetLuma } from "../../model/lumaBook";
import { LumaMatch } from "../LumaMatch";
import { UNSAVED_TEXT } from "../parts";

const EV = "0x00000000000000000000000000000000000000Ee";
const ALICE = "0x00000000000000000000000000000000000000A1";
const GUEST = "0x00000000000000000000000000000000000000c3";

describe("Guests tab: the Luma list and this browser", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    forgetLuma(EV, ALICE);
  });

  it("never asks the organiser to hand the guest list to an AI tool, and says names stay in this browser", () => {
    render(<LumaMatch contract={EV} owner={ALICE} booked={[]} />);
    expect(screen.getByTestId("luma-match")).toHaveTextContent("Names and emails stay in this browser only");
    expect(screen.getByTestId("luma-match")).not.toHaveTextContent(/\bAI\b|agent/);
  });

  it("tells the organiser when the list could not be saved in this browser", () => {
    render(<LumaMatch contract={EV} owner={ALICE} booked={[]} />);
    expect(screen.queryByTestId("luma-unsaved")).toBeNull();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    act(() => {
      addNames(EV, ALICE, [{ wallet: GUEST, name: "Erin", email: "e@x.io" }]);
    });
    expect(screen.getByTestId("luma-unsaved")).toHaveTextContent(UNSAVED_TEXT);
    act(() => forgetLuma(EV, ALICE));
    expect(screen.queryByTestId("luma-unsaved")).toBeNull();
  });
});
