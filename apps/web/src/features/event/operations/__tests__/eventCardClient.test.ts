import { hardhat } from "viem/chains";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEventCardClient } from "../eventCardClient";

describe("createEventCardClient", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("never lets Next's data cache keep an RPC answer", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 0, result: "0x1" }), {
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetch);
    await createEventCardClient(hardhat).getBlockNumber();
    expect(fetch).toHaveBeenCalled();
    const init = (fetch.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(init.cache).toBe("no-store");
  });
});
