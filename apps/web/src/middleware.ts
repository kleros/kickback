import { NextResponse, type NextRequest } from "next/server";

import { buildCsp } from "@/config/csp";

/**
 * Every page gets its own script nonce: Next stamps its scripts with it (read from the request's CSP header), and
 * the same policy goes out on the response, so a script injected into the page is refused.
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
  matcher: [
    {
      // pages only: not the API, static files, images or the link-preview pictures
      source: "/((?!api/|_next/static|_next/image|favicon.ico|icon.png|.*opengraph-image).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
