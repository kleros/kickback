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
    // the venue's name as Luma shows it, the address under it, and Maps searching the named place
    expect(section.querySelector(".ed-venue-name")).toHaveTextContent("Gray Area");
    expect(section).toHaveTextContent("2665 Mission St, San Francisco, CA 94110, USA");
    expect(section.querySelector("iframe")?.getAttribute("title")).toBe("Map of Gray Area");
    expect(section.querySelector("iframe")?.getAttribute("src")).toContain("q=Gray%20Area%2C%202665%20Mission%20St");
    expect(
      within(section)
        .getByRole("link", { name: /Open in Maps/ })
        .getAttribute("href"),
    ).toContain("query=Gray%20Area%2C%202665%20Mission%20St");
    // the Luma card names the event and Luma
    expect(
      within(details).getByRole("link", { name: /Kleros Builders Night \(opens Luma in a new tab\)/ }),
    ).toBeVisible();
  });

  it("ends the hosts with a +N more chip linking to Luma when there are more than eight", async () => {
    const many = structuredClone(lumaPublicFull);
    (many.data as Record<string, unknown>).hosts = Array.from({ length: 12 }, (_, i) => ({
      name: `Host number ${i + 1}`,
    }));
    show(answer(parseLuma(many)));
    await screen.findByTestId("event-venue");
    const hosts = within(screen.getByTestId("event-details")).getByLabelText("Hosts");
    expect(hosts).toHaveTextContent("Host number 8");
    expect(hosts).not.toHaveTextContent("Host number 9");
    const more = within(hosts).getByRole("link", { name: "4 more hosts on Luma (opens in a new tab)" });
    expect(more).toHaveTextContent("+4 more");
    expect(more).toHaveAttribute("href", "https://luma.com/cc7vxzrr");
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

  it("holds the poster's place while loading, then shows the same Luma card only for a private event or an error", async () => {
    const loading = show(() => new Promise<Response>(() => {}));
    expect(screen.getByTestId("event-details")).toHaveTextContent("Luma event page");
    // the poster's place is kept above the Luma card, so the card is not pushed down when Luma answers
    expect(screen.getByTestId("poster-placeholder")).toBeInTheDocument();
    loading.view.unmount();

    const hidden = show(answer(parseLuma(lumaPrivate)));
    await waitFor(() => expect(hidden.fetcher).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId("poster-placeholder")).toBeNull());
    const settled = hidden.view.container.innerHTML;
    expect(screen.getByTestId("event-details")).toHaveTextContent("Luma event page");
    expect(hidden.view.container).not.toHaveTextContent("Private dinner");
    expect(hidden.view.container).not.toHaveTextContent("Second host");
    hidden.view.unmount();

    const failed = show(answer({ error: "Luma details unavailable." }, 502));
    await waitFor(() => expect(failed.fetcher).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId("poster-placeholder")).toBeNull(), { timeout: 5000 });
    expect(failed.view.container.innerHTML).toBe(settled);
  });
});
