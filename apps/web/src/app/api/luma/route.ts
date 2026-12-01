import { lumaDetails } from "@/features/event/info/luma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CACHED = {
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=86400",
  "Netlify-CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400, durable",
  "X-Content-Type-Options": "nosniff",
};

/**
 * GET /api/luma?url=<Luma event page>: a public Luma event's details; for any other event only its name and times
 * (what its Luma page shows anyone with the link, for the create form). Cover, description, hosts and venue never leave
 * the server for a private one.
 */
export async function GET(request: Request) {
  try {
    const result = await lumaDetails(new URL(request.url).searchParams.get("url") ?? "");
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
