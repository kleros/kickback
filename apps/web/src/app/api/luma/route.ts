import { lumaDetails } from "@/features/event/info/luma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Stale answers are served for at most 5 more minutes, so an event made private stops showing its details soon.
// Netlify keys its cache on the url parameter only: other parameters cannot force a fresh request to Luma.
const CACHED = {
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=300",
  "Netlify-CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=300, durable",
  "Netlify-Vary": "query=url",
  "X-Content-Type-Options": "nosniff",
};

/** Only ?url=…, given once: anything else is refused before Luma is asked. */
function lumaParam(request: Request): string {
  const params = new URL(request.url).searchParams;
  const keys = [...params.keys()];
  if (keys.length !== 1 || keys[0] !== "url") throw new Error("Only the url parameter is accepted.");
  return params.get("url")!;
}

/**
 * GET /api/luma?url=<Luma event page>: a public Luma event's details; for any other event only its name and times
 * (what its Luma page shows anyone with the link, for the create form). Cover, description, hosts and venue never leave
 * the server for a private one.
 */
export async function GET(request: Request) {
  try {
    const result = await lumaDetails(lumaParam(request));
    const body =
      result.visibility === "public"
        ? result
        : { visibility: "private", ...(result.basics ? { basics: result.basics } : {}) };
    return Response.json(body, { headers: CACHED });
  } catch {
    return Response.json(
      { error: "Luma details unavailable." },
      { status: 502, headers: { "Cache-Control": "public, max-age=30", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
