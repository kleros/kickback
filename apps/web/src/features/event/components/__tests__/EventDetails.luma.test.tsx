import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { KickbackEvent } from "../../api/useEvent";
import { lumaPrivate, lumaPublicFull, lumaPublicNoGeo } from "../../info/__tests__/lumaFixtures";
import { parseLuma } from "../../info/luma";
import { EventDetails } from "../EventDetails";

const event = {
  contract: "0x1111111111111111111111111111111111111111",
  eventName: "Dinner on chain",
  eventStart: Date.UTC(2026, 11, 3, 18) / 1000,
  eventEnd: Date.UTC(2026, 11, 3, 22) / 1000,
  clock: { offset: 0, zone: "GMT" },
  lumaUrl: "https://luma.com/cc7vxzrr",
} as unknown as KickbackEvent;

function show(answer: () => Promise<Response>) {
  const fetcher = vi.fn(answer);
  vi.stubGlobal("fetch", fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <EventDetails event={event} />
    </QueryClientProvider>,
  );
  return { fetcher, view };
}
const answer =
  (body: unknown, status = 200) =>
  async () =>
    Response.json(body, { status });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("event details from Luma", () => {
  it("shows a public event's poster, description, hosts and map, under the contract's name and dates", async () => {
    const { fetcher } = show(answer(parseLuma(lumaPublicFull)));
    const section = await screen.findByTestId("event-venue");
    expect(fetcher).toHaveBeenCalledWith(
      `/api/luma?url=${encodeURIComponent("https://luma.com/cc7vxzrr")}`,
      expect.anything(),
    );
    const details = screen.getByTestId("event-details");
    // the contract's own name and dates, never Luma's
    expect(within(details).getByRole("heading", { level: 2 })).toHaveTextContent("Dinner on chain");
    expect(details).toHaveTextContent("Thu 3 Dec 2026, 18:00 – 22:00 GMT");
    expect(details.querySelector(".ed-cover")?.getAttribute("src")).toMatch(
      /^(http:\/\/localhost(:\d+)?)?\/api\/preview\/image\?url=/,
    );
    expect(details.querySelector(".ed-cover")?.getAttribute("loading")).toBe("lazy");
    expect(details).toHaveTextContent("Join us for an evening of demos.");
    const link = within(details).getByRole("link", { name: "read the docs" });
    expect(link).toHaveAttribute("href", "https://docs.kleros.io");
    expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
    expect(link).toHaveAttribute("target", "_blank");
    expect(within(details).getByRole("heading", { level: 3, name: "Schedule" })).toBeVisible();
    expect(within(details).getAllByRole("listitem")).toHaveLength(2);
    const hosts = within(details).getByLabelText("Hosts");
    expect(hosts).toHaveTextContent("Kleros | Events");
    expect(hosts.querySelector("img")?.getAttribute("src")).toMatch(
      /^(http:\/\/localhost(:\d+)?)?\/api\/preview\/image\?url=/,
    );
    expect(section).toHaveTextContent("2665 Mission St, San Francisco, CA 94110, USA");
    expect(section.querySelector("iframe")?.getAttribute("src")).toBe(
      "https://www.google.com/maps?q=37.7545%2C-122.4189&output=embed",
    );
    expect(within(section).getByRole("link", { name: /Open in Maps/ })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/search/?api=1&query=37.7545%2C-122.4189",
    );
    // the Luma card names the event and Luma
    expect(
      within(details).getByRole("link", { name: /Kleros Builders Night \(opens Luma in a new tab\)/ }),
    ).toBeVisible();
  });

  it("drops a cover or host picture that cannot load, keeping the poster's name and dates", async () => {
    show(answer(parseLuma(lumaPublicFull)));
    await screen.findByTestId("event-venue");
    const details = screen.getByTestId("event-details");
    // one picture of the event: the Luma card is a text card when there is a cover
    expect(details.querySelector(".ed-preview img")).toBeNull();
    fireEvent.error(details.querySelector(".ed-cover")!);
    fireEvent.error(within(details).getByLabelText("Hosts").querySelector("img")!);
    await waitFor(() => expect(details.querySelector(".ed-cover")).toBeNull());
    expect(within(details).getByLabelText("Hosts").querySelector("img")).toBeNull();
    expect(within(details).getByRole("heading", { level: 2 })).toHaveTextContent("Dinner on chain");
    expect(details).toHaveTextContent("Thu 3 Dec 2026, 18:00 – 22:00 GMT");
  });

  it("shows only the area and no map when Luma keeps the address for registered guests", async () => {
    show(answer(parseLuma(lumaPublicNoGeo)));
    const venue = await screen.findByTestId("event-venue");
    expect(venue).toHaveTextContent("Mission District, San Francisco, CA");
    expect(venue).toHaveTextContent("The exact address is on Luma, for registered guests.");
    expect(venue.querySelector("iframe")).toBeNull();
    expect(within(venue).queryByRole("link")).toBeNull();
  });

  it("cuts a long description and opens it on Read more", async () => {
    const long = structuredClone(lumaPublicFull);
    (long.data.description_mirror.content as unknown[]).push({
      type: "paragraph",
      content: [{ type: "text", text: "word ".repeat(80) + "END" }],
    });
    show(answer(parseLuma(long)));
    const more = await screen.findByRole("button", { name: "Read more" });
    expect(screen.getByTestId("event-details")).not.toHaveTextContent("END");
    await userEvent.click(more);
    expect(screen.getByTestId("event-details")).toHaveTextContent("END");
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  });

  it("shows exactly the same section for a private event, an error and while loading: the Luma card only", async () => {
    const loading = show(() => new Promise<Response>(() => {}));
    const before = loading.view.container.innerHTML;
    expect(screen.getByTestId("event-details")).toHaveTextContent("Luma event page");
    loading.view.unmount();

    const failed = show(answer({ error: "Luma details unavailable." }, 502));
    await waitFor(() => expect(failed.fetcher).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(failed.view.container.innerHTML).toBe(before);
    failed.view.unmount();

    const hidden = show(answer(parseLuma(lumaPrivate)));
    await waitFor(() => expect(hidden.fetcher).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(hidden.view.container.innerHTML).toBe(before);
    expect(hidden.view.container).not.toHaveTextContent("Private dinner");
    expect(hidden.view.container).not.toHaveTextContent("Second host");
  });
});
