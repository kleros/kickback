import { cache } from "react";

import { DEFAULT_CHAIN } from "@/config/chains";

import { createEventCardClient } from "./eventCardClient";
import { readEventCard } from "./openGraph";
import { lumaDetails } from "../info/luma";

const publicClient = createEventCardClient(DEFAULT_CHAIN);

/** The Luma event's time zone (public or private page), or null when Luma does not answer. */
async function lumaZone(lumaUrl: string): Promise<string | null> {
  const result = await lumaDetails(lumaUrl);
  return result.visibility === "public" ? result.details.timezone : (result.basics?.timezone ?? null);
}

export const serverEventCard = cache((contract: string) => readEventCard(publicClient, contract, undefined, lumaZone));
