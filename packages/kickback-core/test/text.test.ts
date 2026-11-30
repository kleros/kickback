import { describe, expect, it } from "vitest";
import { presenceEventAbi } from "@kickback/contracts";
import { encodeErrorResult } from "viem";

import { errorText, revertName } from "../src/errorText";
import { cleanName, csvCell, displayName, fmtEth, readableUnits } from "../src/text";

describe("readableUnits", () => {
  it("rounds to the nearest last digit, so a wei of dust does not change the digits", () => {
    expect(readableUnits(15999999999999999n, 18)).toBe("≈0.016");
    expect(readableUnits(49999999999999998n, 18)).toBe("≈0.05");
    expect(readableUnits(16666666666666666n, 18)).toBe("≈0.016667");
    expect(readableUnits(999999500000000000n, 18)).toBe("≈1");
  });
  it("keeps exact amounts exact and shows dust in full", () => {
    expect(readableUnits(11186000000000000n, 18)).toBe("0.011186");
    expect(readableUnits(10000000000000000n, 18)).toBe("0.01");
    expect(readableUnits(1n, 18)).toBe("0.000000000000000001");
  });
  it("leaves tokens with few decimals alone", () => {
    expect(readableUnits(1234567n, 6)).toBe("1.234567");
    expect(readableUnits(25n, 0)).toBe("25");
  });
  it("fmtEth follows the same rule", () => {
    expect(fmtEth(15999999999999999n)).toBe("≈0.016 ETH");
    expect(fmtEth(10n ** 16n)).toBe("0.01 ETH");
  });
});

describe("revert decoding through nested error data", () => {
  const TOO_LATE = "0xecdd1c29";
  it("finds Hardhat's {data:{message,data}} answer", () => {
    const e = {
      message: "Internal error",
      code: -32603,
      data: { message: "reverted with custom error 'TooLate()'", data: TOO_LATE },
    };
    expect(revertName(e)).toBe("TooLate");
    expect(errorText(e)).toBe("Too late: this window has closed.");
  });
  it("finds a viem-wrapped Hardhat answer (cause → data → data)", () => {
    const e = { shortMessage: "An internal error was received.", cause: { code: -32603, data: { data: TOO_LATE } } };
    expect(revertName(e)).toBe("TooLate");
  });
  it("finds MetaMask's {data:{code:3,data}} and {data:{originalError:{data}}}", () => {
    expect(revertName({ code: -32603, data: { code: 3, data: TOO_LATE } })).toBe("TooLate");
    expect(revertName({ code: -32603, data: { originalError: { data: TOO_LATE } } })).toBe("TooLate");
  });
});

describe("LUMA_URL and lumaLinkProblem", () => {
  it("accepts only public Luma event pages", async () => {
    const { LUMA_URL } = await import("../src/text");
    for (const ok of [
      "https://luma.com/abc123",
      "https://lu.ma/abc123",
      "https://luma.com/event/evt-AbC12",
      "https://www.luma.com/my-dinner/",
    ])
      expect(LUMA_URL.test(ok), ok).toBe(true);
    for (const bad of [
      "https://luma.com/abc123?tk=xyz",
      "https://luma.com/event/manage/evt-abc",
      "https://luma.com/home",
      "https://luma.com/calendar/manage/cal-x",
      "https://luma.com/create",
      "https://luma.com/user/someone",
      "https://luma.com/",
    ])
      expect(LUMA_URL.test(bad), bad).toBe(false);
  });

  it("names what is wrong with a pasted link", async () => {
    const { lumaLinkProblem } = await import("../src/text");
    expect(lumaLinkProblem("https://luma.com/abc123")).toBeNull();
    expect(lumaLinkProblem("https://luma.com/event/evt-x1")).toBeNull();
    expect(lumaLinkProblem("https://luma.com/abc123?tk=xyz")?.kind).toBe("token");
    expect(lumaLinkProblem("https://luma.com/abc123?utm_source=x")?.kind).toBe("query");
    expect(lumaLinkProblem("https://luma.com/event/manage/evt-abc")?.kind).toBe("manage");
    expect(lumaLinkProblem("https://luma.com/calendar/manage/cal-x")?.kind).toBe("manage");
    expect(lumaLinkProblem("https://luma.com/home")?.kind).toBe("other");
    expect(lumaLinkProblem("not a link")?.kind).toBe("other");
    expect(lumaLinkProblem("luma.com/abc123")?.text).toBe(
      "Start the link with https://, such as https://luma.com/abc123.",
    );
  });

  it("completes a Luma link typed without https://", async () => {
    const { withHttps, lumaLinkProblem } = await import("../src/text");
    expect(withHttps("luma.com/abc123")).toBe("https://luma.com/abc123");
    expect(withHttps(" lu.ma/abc123 ")).toBe("https://lu.ma/abc123");
    expect(withHttps("http://lu.ma/abc123")).toBe("https://lu.ma/abc123");
    expect(withHttps("https://luma.com/abc123")).toBe("https://luma.com/abc123");
    expect(withHttps("example.com/x")).toBe("example.com/x");
    // the query is left for lumaLinkProblem to report
    expect(lumaLinkProblem(withHttps("luma.com/abc123?tk=x"))?.kind).toBe("token");
    expect(lumaLinkProblem(withHttps("luma.com/event/manage/evt-x"))?.kind).toBe("manage");
  });
});

describe("BadConfig in plain words", () => {
  const bad = (field: string) => encodeErrorResult({ abi: presenceEventAbi, errorName: "BadConfig", args: [field] });
  it("never shows the contract's field name", () => {
    for (const f of ["eventEnd", "claimDeadline", "depositAmount", "challengePeriod", "matchPeriod", "policyURI"]) {
      expect(errorText({ data: bad(f) })).not.toContain(f);
    }
  });
  it("explains a passed or too distant end time", () => {
    expect(errorText({ data: bad("eventEnd") })).toBe(
      "The event's end time has already passed, or is more than 2 years away. Check the end time and that your device's clock is right.",
    );
    expect(errorText({ data: bad("claimDeadline") })).toBe("Choose 7 to 90 days to confirm who came.");
    expect(errorText({ data: bad("policyURI") })).toBe("One of the event's settings is not valid.");
  });
});

describe("csvCell", () => {
  it("guards every piece a semicolon-locale spreadsheet would start a formula with", () => {
    expect(csvCell("Bob;=1+2;@x")).toBe(`"Bob;'=1+2;'@x"`);
    expect(csvCell("x;=1")).toBe(`"x;'=1"`);
    expect(csvCell("=1")).toBe("'=1");
    expect(csvCell("a; b")).toBe(`"a; b"`);
    expect(csvCell("plain")).toBe("plain");
  });
});

describe("cleanName", () => {
  it("removes direction overrides and zero-width characters, keeping emoji joiners", () => {
    expect(cleanName("‮gnp.exe Ann Zo​e​​ Zed")).toBe("gnp.exe Ann Zoe Zed");
    const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
    expect(cleanName(`Ann ${family}`)).toBe(`Ann ${family}`);
    expect(cleanName("Kleros​ Officialㅤ")).toBe("Kleros Official");
    expect(displayName("ㅤㅤ", "0x1234…abcd")).toBe("0x1234…abcd");
    expect(cleanName("Kleros Party ‮tnevE laiciffO")).toBe("Kleros Party tnevE laiciffO");
  });
});
