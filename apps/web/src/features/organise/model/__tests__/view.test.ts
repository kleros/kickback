import { describe, expect, it } from "vitest";

import { LUMA_LINK_HINT, when } from "../view";

describe("the create form's Luma link hint", () => {
  it("says the link is public on Ethereum for good, in one short line", () => {
    expect(LUMA_LINK_HINT).toMatch(/public on Ethereum for good/);
    expect(LUMA_LINK_HINT.length).toBeLessThanOrEqual(80);
  });
});

describe("when", () => {
  it("leaves out this year, and shows any other year as the guest page does", () => {
    const thisYear = new Date().getFullYear();
    const same = Date.UTC(thisYear, 5, 15, 9, 58) / 1000;
    const next = Date.UTC(thisYear + 1, 5, 15, 9, 58) / 1000;
    const plain = (s: string) => s.replace(/\u00a0/g, " ");
    expect(plain(when(same))).not.toContain(String(thisYear));
    expect(plain(when(same))).toMatch(/^\w{3} \d{1,2} Jun, \d{2}:\d{2} /);
    expect(plain(when(next))).toMatch(new RegExp(`^\\w{3} \\d{1,2} Jun ${thisYear + 1}, \\d{2}:\\d{2} `));
    // the line breaks only after the comma
    expect(when(next).split(" ")).toHaveLength(2);
  });
});
