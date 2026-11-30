"use client";

import { useState } from "react";

import { Button } from "react-aria-components";

import { CopyButton } from "@/components/ui/CopyButton";
import { ArrowUpIcon, LinkedInIcon, TelegramIcon, XIcon } from "@/components/ui/icons";

import { useShare } from "../hooks/useShare";
import { shareUrls } from "../model/socialShare";

const MARKS = { X: XIcon, LinkedIn: LinkedInIcon, Telegram: TelegramIcon };

export function ShareRow({ text, luma, guestLink }: { text: string; luma: string; guestLink: string }) {
  const share = useShare(text, luma || guestLink);
  // the browser refused to copy (wallet in-app browsers): show the invite text to copy by hand
  const [failed, setFailed] = useState(false);
  return (
    <div>
      <p className="receipt-share-label">
        {luma ? "Invite friends (shares the Luma event link)" : "Invite friends (shares this page)"}
      </p>
      <div className="receipt-share" aria-label="Invite friends" data-testid="share-row">
        {share.native ? (
          <Button className="kb-icon-btn" aria-label="Share" onPress={() => void share.share()}>
            <ArrowUpIcon />
          </Button>
        ) : (
          Object.entries(shareUrls(text, luma, guestLink)).map(([name, href]) => {
            const Mark = MARKS[name as keyof typeof MARKS];
            return (
              <a
                key={name}
                href={href}
                className="kb-icon-btn"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Share on ${name}`}
              >
                {Mark ? <Mark /> : name}
              </a>
            );
          })
        )}
        <CopyButton value={text} label="Copy text" onFailed={() => setFailed(true)} />
      </div>
      {failed && (
        <>
          <p role="status" className="og-note">
            Could not copy. Press and hold the text to copy.
          </p>
          <p className="kb-mono kb-select" data-testid="share-text">
            {text}
          </p>
        </>
      )}
      {share.error && (
        <p role="status" className="og-note">
          {share.error}
        </p>
      )}
    </div>
  );
}
