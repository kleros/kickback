import { NextResponse, type NextRequest } from "next/server";

import { buildCsp } from "@/config/csp";

/**
 * Every page gets its own script nonce: Next stamps its scripts with it (read from the request's CSP header), and
 * the same policy goes out on the response, so a script injected into the page is refused. Prefetches get one too.
 * The paths skipped here get a fixed, stricter policy from next.config.mjs instead (STATIC_CSP_SOURCES).
 */
export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce);
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // every path except the API, static files, images and the link-preview pictures (each as a whole path or segment);
  // keep in step with STATIC_CSP_SOURCES in next.config.mjs
  matcher: ["/((?!api/|_next/static/|_next/image$|favicon\\.ico$|icon\\.png$|event/[^/]+/opengraph-image$).*)"],
};
