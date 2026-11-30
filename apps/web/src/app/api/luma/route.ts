import { lumaDetails } from "@/features/event/info/luma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CACHED = {
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=86400",
  "Netlify-CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400, durable",
  "X-Content-Type-Options": "nosniff",
};

/**
 * GET /api/luma?url=<Luma event page>: a public Luma event's details, or only {visibility: "private"} for any other
 * event (the details never leave the server for a private one).
 */
export async function GET(request: Request) {
  try {
    const result = await lumaDetails(new URL(request.url).searchParams.get("url") ?? "");
    return Response.json(result.visibility === "public" ? result : { visibility: "private" }, { headers: CACHED });
  } catch {
    return Response.json(
      { error: "Luma details unavailable." },
      { status: 502, headers: { "Cache-Control": "public, max-age=30", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
