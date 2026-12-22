"use client";

import { useState } from "react";
import { dismissTipAction } from "@/app/help-actions";
import { TealMark } from "@/components/brand-mark";
import { HELP_OPEN_EVENT } from "@/components/help/help-sheet";
import { HOW_IT_WORKS, VIDEO_INTRO } from "@/lib/help/copy";
import type { TipId } from "@/lib/help/tips";

/** Hide at once, then remember on the account; a failed save only means the tip may come back. */
function useDismiss(tip: TipId) {
  const [hidden, setHidden] = useState(false);
  const dismiss = () => {
    setHidden(true);
    void dismissTipAction(tip).catch(() => undefined);
  };
  return [hidden, dismiss] as const;
}

/**
 * Home first run (help layer, 2026-10-08): the whole loop in three steps, under the composer, so a
 * new creator knows what Produce makes before they press it. Gone after "Got it" or the first Video.
 * Signed out it always shows, without "Got it".
 */
export function HowItWorks({ dismissible }: { dismissible: boolean }) {
  const [hidden, dismiss] = useDismiss("home-how");
  if (hidden) return null;
  return (
    <section className="how-strip" aria-labelledby="how-title">
      <div className="how-head">
        <h2 id="how-title">How it works</h2>
        <span className="how-actions">
          <button type="button" className="how-link" onClick={() => window.dispatchEvent(new Event(HELP_OPEN_EVENT))}>
            More in Help
          </button>
          {dismissible ? (
            <button type="button" className="how-link is-strong" onClick={dismiss}>
              Got it
            </button>
          ) : null}
        </span>
      </div>
      <ol className="how-steps">
        {HOW_IT_WORKS.map((step) => (
          <li key={step.title}>
            <b>{step.title}</b>
            <span>{step.body}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The first Video a creator opens: one line on the five steps, Ask Teal and the Teleprompter. */
export function VideoIntro() {
  const [hidden, dismiss] = useDismiss("video-intro");
  if (hidden) return null;
  return (
    <aside className="video-intro" aria-labelledby="video-intro-title">
      <span className="video-intro-mark" aria-hidden="true">
        <TealMark size={22} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="video-intro-title">{VIDEO_INTRO.title}</h2>
        <p>{VIDEO_INTRO.body}</p>
      </div>
      <button type="button" className="btn-secondary video-intro-ok" onClick={dismiss}>
        Got it
      </button>
    </aside>
  );
}
