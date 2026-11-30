import { expect, it } from "vitest";

import { buildCsp } from "../csp";

it("lets only this request's nonce run scripts, never an injected inline one", () => {
  const csp = buildCsp("abc123", false);
  const script = csp.split("; ").find((d) => d.startsWith("script-src "))!;
  expect(script).toBe("script-src 'self' 'nonce-abc123'");
  expect(script).not.toContain("unsafe-inline");
  expect(buildCsp("abc123", true)).toContain("'unsafe-eval'");
});
