// @vitest-environment node
import { getMiddlewareMatchers } from "next/dist/build/analysis/get-page-static-info";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { NextRequest } from "next/server";

import { expect, it } from "vitest";

import nextConfig, { STATIC_CSP, STATIC_CSP_SOURCES } from "../../next.config.mjs";
import { config, middleware } from "../middleware";

const page = "http://localhost/event/0x5FbDB2315678afecb367f032d93F642f64180aa3";

const run = (headers?: Record<string, string>) => {
  const response = middleware(new NextRequest(page, { headers }));
  const csp = response.headers.get("Content-Security-Policy")!;
  return { csp, nonce: response.headers.get("x-middleware-request-x-nonce")!, response };
};

it("sends each request a policy with its own fresh nonce, on the response and to the page", () => {
  const first = run();
  const second = run();
  expect(first.nonce).toBeTruthy();
  expect(first.nonce).not.toBe(second.nonce);
  for (const { csp, nonce, response } of [first, second]) {
    const directives = csp.split("; ");
    expect(directives).toContain(`script-src 'self' 'nonce-${nonce}'`);
    for (const directive of ["default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'"])
      expect(directives).toContain(directive);
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
  }
});

it("gives prefetches a policy too", () => {
  const { csp, nonce } = run({ "next-router-prefetch": "1", purpose: "prefetch" });
  expect(csp).toContain(`'nonce-${nonce}'`);
});

const [matcher] = getMiddlewareMatchers(config.matcher, {});
const middlewareRuns = (path: string) => new RegExp(matcher!.regexp).test(path);
const staticCsp = (path: string) => STATIC_CSP_SOURCES.some((source) => getPathMatch(source)(path) !== false);

it.each([
  ["/", true],
  ["/create", true],
  ["/event/0xab", true],
  ["/event/0xab/organise", true],
  ["/opengraph-image-gallery", true],
  ["/event/opengraph-image", true],
  ["/event/0xab/opengraph-image/x", true],
  ["/apiary", true],
  ["/icon.png.html", true],
  ["/api/luma", false],
  ["/api/preview/image", false],
  ["/_next/static/chunks/main.js", false],
  ["/_next/image", false],
  ["/favicon.ico", false],
  ["/icon.png", false],
  ["/event/0xab/opengraph-image", false],
])("%s: middleware runs %s, and the fixed policy applies exactly where it does not", (path, runs) => {
  expect(middlewareRuns(path)).toBe(runs);
  expect(staticCsp(path)).toBe(!runs);
});

it("sends the fixed policy on the skipped paths, allowing nothing there", async () => {
  const rules = await nextConfig.headers!();
  const withCsp = rules.filter((rule) => rule.headers.some((h) => h.key === "Content-Security-Policy"));
  expect(withCsp.map((rule) => rule.source)).toEqual(STATIC_CSP_SOURCES);
  for (const rule of withCsp) expect(rule.headers).toEqual([{ key: "Content-Security-Policy", value: STATIC_CSP }]);
  expect(STATIC_CSP.split("; ")).toEqual(expect.arrayContaining(["default-src 'none'", "frame-ancestors 'none'"]));
});
