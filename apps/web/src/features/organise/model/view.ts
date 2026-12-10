import { readableUnits } from "@kickback/core";
import { formatUnits, isAddress, type Address } from "viem";

import { isShowableTime } from "@/utils/time";

import type { Phase } from "./phase";
import type { Gate } from "./shared";

/** An amount as the organiser reads it: "0.011186 ETH", "25 USDC". */
export const assetText = (
  units: bigint | null | undefined,
  asset: { symbol: string; decimals: number } = { symbol: "ETH", decimals: 18 },
) => (units === null || units === undefined ? "—" : `${readableUnits(units, asset.decimals)} ${asset.symbol}`);
/** A configured amount (the deposit, or a whole multiple of it) in full, never rounded: "0.0123456789 ETH". */
export const exactAssetText = (
  units: bigint | null | undefined,
  asset: { symbol: string; decimals: number } = { symbol: "ETH", decimals: 18 },
) => (units === null || units === undefined ? "—" : `${formatUnits(units, asset.decimals)} ${asset.symbol}`);
export const ethText = (units: bigint | null | undefined) => assetText(units);

/**
 * A deadline as the organiser reads it, on this device's clock with its time zone: "Thu 26 Nov, 07:50 GMT", with
 * the year when it is not this year ("Wed 15 Dec 2027, 09:58 GMT", as the guest page shows it).
 * The date and the time are each kept on one line; the line can break only after the comma.
 */
export const when = (unix: number) => {
  if (!isShowableTime(unix)) return "Date not available";
  const d = new Date(unix * 1000);
  const otherYear = d.getFullYear() !== new Date().getFullYear();
  return (
    new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(otherYear ? { year: "numeric" as const } : {}),
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
    })
      .format(d)
      // "Wed, 15 Dec 2027 at 09:58" (some ICU versions) reads "Wed 15 Dec 2027, 09:58", as zonedDateText has it
      .replace(/^(\w+),? /, "$1 ")
      .replace(/ at /, ", ")
      .replace(/ (?!\d{2}:)/g, "\u00a0")
  );
};

export type Tone = "live" | "ok" | "warn" | "end";

export const PHASE_TONE: Record<Phase, Tone> = {
  "Deposits open": "live",
  "Live now": "live",
  "Attendance due": "warn",
  "List not closed": "warn",
  "Challenge window": "live",
  "Challenges pending": "warn",
  "Payouts ready": "ok",
  "Payouts released": "end",
  Cancelled: "end",
  "Past the deadline": "warn",
  Ended: "end",
};

/**
 * A gate whose only blocker left is something the dialog asks for (a typed word, an amount, a guest) opens
 * the dialog; any other reason keeps the control locked and is shown beside it.
 */
export function openable(value: Gate, ...askedInDialog: string[]): Gate {
  if (value.enabled) return value;
  const reason = (value.lockedReason ?? "").toLowerCase();
  return askedInDialog.some((needle) => reason.includes(needle.toLowerCase()))
    ? { enabled: true, lockedReason: null }
    : value;
}

export function openAddress(input: string): { address: Address | null; error: string | null } {
  const text = input.trim();
  if (!text) return { address: null, error: "Paste the event's contract address." };
  if (!isAddress(text, { strict: false }))
    return {
      address: null,
      error: "That is not a valid address: it starts with 0x, followed by 40 letters and numbers.",
    };
  return { address: text as Address, error: null };
}

export const shortHex = (value: string, chars = 4) =>
  value.length > chars * 2 + 2 ? `${value.slice(0, chars + 2)}…${value.slice(-chars)}` : value;

/** Tone of a guest row's status line. */
export function statusTone(status: string): "ok" | "warn" | "err" | "end" {
  if (/^(Registered|Paid out|Deposit found)/.test(status)) return "ok";
  if (/nothing to send/i.test(status)) return "end";
  if (/(Less than|failed|another network|not found|outside)/i.test(status)) return "err";
  return "warn";
}

/**
 * The create form's hint under the Luma link: the link is written on Ethereum when the event is created, where anyone
 * can read it and nobody can remove it (also the link of a private Luma event).
 */
export const LUMA_LINK_HINT = "Required. Guests register there. The link is public on Ethereum for good.";

export const TYPED_WORDS = {
  close: "CLOSE",
  noShow: "NOSHOW",
  release: "RELEASE",
  sweep: "SWEEP",
  cancel: "CANCEL",
} as const;

/** The case jurors read, as its question then its paragraphs; text that is not the case JSON is shown whole. */
export function caseView(text: string): string[] {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object") {
      const { title, question, description } = parsed as Record<string, unknown>;
      const head = typeof question === "string" && question ? question : typeof title === "string" ? title : "";
      const body = typeof description === "string" ? description.split(/\n\s*\n/).filter(Boolean) : [];
      if (head || body.length) return [head, ...body];
    }
  } catch {
    // not JSON: shown as it is
  }
  return [text];
}

/** The note for guests once the list is posted: Luma can send it to every registered guest. */
export const listPostedMessage = (name: string, until: string, guestLink: string) =>
  `The attendance list for ${name} is posted. Check you are on it before ${until}. If you came and are not on it, challenge on the event page: ${guestLink}`;
