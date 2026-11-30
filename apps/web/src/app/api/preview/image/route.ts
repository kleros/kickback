import { previewImage } from "@/features/event/info/preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const headers = {
    "Content-Security-Policy": "default-src 'none'",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=3600",
  };
  try {
    const { bytes, mime, url } = await previewImage(new URL(request.url).searchParams.get("url") ?? "");
    // a Luma upload never changes at its address: kept a day in the browser and a week on the CDN
    const cache =
      url.hostname === "images.lumacdn.com"
        ? { "Cache-Control": "public, max-age=86400, s-maxage=604800, immutable" }
        : {};
    return new Response(new Uint8Array(bytes), { headers: { ...headers, ...cache, "Content-Type": mime } });
  } catch {
    return Response.json(
      { error: "Preview image unavailable." },
      { status: 400, headers: { ...headers, "Cache-Control": "no-store" } },
    );
  }
}
