import { expect, it } from "vitest";

import { listPostedMessage } from "../view";

it("tells guests the list is posted, by when to check it, and where to challenge", () => {
  const text = listPostedMessage("Kickback test", "Wed 9 Dec, 18:00 IST", "https://kickback.kleros.io/event/0xabc");
  expect(text).toBe(
    "The attendance list for Kickback test is posted. Check you are on it before Wed 9 Dec, 18:00 IST. If you came and are not on it, challenge on the event page: https://kickback.kleros.io/event/0xabc",
  );
});
