"use client";

import { useQuery } from "@tanstack/react-query";

import { fetchLumaDetails, isLumaEventUrl } from "@/lib/luma";

/**
 * A Luma event's details (public events only), read after the page has drawn: the deposit card never waits for it.
 * Loading, an error or a private event all leave the result without details.
 */
export function useLumaDetails(url: string | null | undefined) {
  return useQuery({
    queryKey: ["luma", url],
    queryFn: ({ signal }) => fetchLumaDetails(url!, undefined, signal),
    enabled: isLumaEventUrl(url),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
    retryDelay: 2000,
    refetchOnWindowFocus: false,
  });
}

/** The public details, or null while loading, on an error, or for a private event. */
export function publicLuma(data: ReturnType<typeof useLumaDetails>["data"]) {
  return data?.visibility === "public" ? data.details : null;
}

/** The name and times for filling in the create form: from a public event's details, or a private event's basics. */
export function lumaBasics(data: ReturnType<typeof useLumaDetails>["data"]) {
  if (!data) return null;
  return data.visibility === "public" ? data.details : (data.basics ?? null);
}
