import { describe, expect, it } from "vitest";

import { earlierCreate } from "../createEarlier";

const hash = `0x${"ab".repeat(32)}` as const;
const now = 10_000_000_000;

describe("earlierCreate", () => {
  it("keeps the Create button locked while an earlier create is pending, however old it is", () => {
    const old = earlierCreate({ record: { hash, at: now - 2 * 3_600_000 }, outcome: "pending" }, now);
    expect(old.pending).toBe(true);
    expect(old.stale).toBe(true);
    const fresh = earlierCreate({ record: { hash, at: now - 60_000 }, outcome: "pending" }, now);
    expect(fresh).toMatchObject({ pending: true, stale: false });
  });

  it("ages out only the one-time notices", () => {
    expect(earlierCreate({ record: { hash, at: now - 2 * 3_600_000 }, outcome: "dropped" }, now).failed).toBe(false);
    expect(earlierCreate({ record: { hash, at: now - 60_000 }, outcome: "dropped" }, now).failed).toBe(true);
    // a confirmed create is read whatever its age, so its record is forgotten and its event linked
    expect(earlierCreate({ record: { hash, at: now - 2 * 3_600_000 }, outcome: "mined" }, now).mined).toBe(hash);
    expect(earlierCreate(undefined, now)).toMatchObject({ pending: false, failed: false, mined: undefined });
  });
});
