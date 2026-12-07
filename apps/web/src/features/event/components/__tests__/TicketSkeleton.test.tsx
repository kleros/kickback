import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { TicketSkeleton } from "../TicketSkeleton";

it("shows the event's name, date and deposit from the server's read while the live read loads, with no button", () => {
  render(
    <TicketSkeleton
      card={{
        title: "Builders Night",
        date: "Mon 30 Nov 2026",
        deposit: "Refundable deposit 0.02 ETH",
        amount: "0.02",
        unit: "ETH",
      }}
    />,
  );
  expect(screen.getByRole("heading", { name: "Builders Night" })).toBeInTheDocument();
  expect(screen.getByText("Mon 30 Nov 2026")).toBeInTheDocument();
  expect(screen.getByTestId("ticket-skeleton")).toHaveTextContent("0.02ETH");
  expect(screen.queryByRole("button")).toBeNull();
});

it("keeps grey bars when there is no server read (a refused or unread event)", () => {
  render(<TicketSkeleton />);
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.getByTestId("ticket-skeleton")).toHaveTextContent("");
});
