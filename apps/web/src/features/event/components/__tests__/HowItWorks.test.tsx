import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { HowItWorks, type HowItWorksProps } from "../HowItWorks";

const END = 1_900_000_000;

const props = (over: Partial<HowItWorksProps> = {}): HowItWorksProps => ({
  amount: "0.02",
  unit: "ETH",
  decimals: 18,
  example: {
    deposits: 10,
    attend: 8,
    noShows: 2,
    held: 0,
    pending: 0,
    ruled: 0,
    lapsed: 0,
    pool: 40_000_000_000_000_000n,
    back: 25_000_000_000_000_000n,
    bonus: 5_000_000_000_000_000n,
    real: false,
    basis: "illustration",
  },
  eventEnd: END,
  claimDeadline: END + 7 * 86_400,
  challengePeriod: 86_400,
  challengeEndsAt: 0,
  clock: null,
  court: "the General Court",
  matchPeriod: 86_400,
  now: END - 3_600,
  phase: 0,
  openCases: 0,
  onDeposit: () => {},
  depositOpen: true,
  ...over,
});

describe("HowItWorks: the guest's part after the event", () => {
  it("tells a guest to check the list, and that no challenge in time loses the deposit", () => {
    render(<HowItWorks {...props()} />);
    const note = screen.getByTestId("challenge-fee");
    expect(note).toHaveTextContent("After the event, check that you are on the list.");
    expect(note).toHaveTextContent("If you are left off and do not challenge in time, you lose your deposit.");
  });

  it("says the deposit comes back to guests on the list, not for a check-in alone", () => {
    const { container } = render(<HowItWorks {...props()} />);
    expect(container).toHaveTextContent("Attendon the list");
    expect(container).not.toHaveTextContent("Attendchecked in");
  });

  it("keeps the past tense once challenges have closed", () => {
    render(<HowItWorks {...props({ phase: 1, challengeEndsAt: END + 86_400, now: END + 2 * 86_400 })} />);
    expect(screen.getByTestId("challenge-fee")).not.toHaveTextContent("check that you are on the list");
  });
});
