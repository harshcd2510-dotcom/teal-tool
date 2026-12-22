"use client";

import { useEffect, useState, useTransition } from "react";
import { makeMyVersionAction, pitchAnglesAction } from "@/app/library/actions";
import type { Angle } from "@/lib/reference-library/angles";
import type { BestOffer } from "@/lib/llm/route-table";
import { BEST_NO_CREDITS, CreditPrice } from "@/components/best-toggle";

export function AnglesPanel({
  collectionId,
  youtubeId,
  onClose,
}: {
  collectionId: string;
  youtubeId: string;
  onClose: () => void;
}) {
  const [angles, setAngles] = useState<Angle[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [round, setRound] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [best, setBest] = useState<BestOffer | null>(null);
  const [bestOn, setBestOn] = useState(false);

  useEffect(() => {
    start(async () => {
      const out = await pitchAnglesAction({ collectionId, youtubeId });
      setAngles(out.angles ?? null);
      if (out.best !== undefined) setBest(out.best);
      setError(out.angles ? null : (out.error ?? "Couldn't pitch angles — try again"));
    });
  }, [collectionId, youtubeId, round]);

  return (
    <div className="angles-panel" role="region" aria-label="Your angles">
      <div className="flex items-center justify-between">
        <strong className="text-sm">Your angles</strong>
        <button type="button" className="text-sm text-[var(--text-muted)]" onClick={onClose}>
          Close
        </button>
      </div>
      {pending ? <p className="text-sm text-[var(--text-secondary)]">Teal is thinking…</p> : null}
      {submitting ? <p className="text-sm text-[var(--text-secondary)]">Starting your video…</p> : null}
      {!pending && error ? <p className="text-sm text-[var(--accent-red)]">{error}</p> : null}
      {!pending
        ? angles?.map((angle, index) => (
            <form key={`${round}-${index}`} action={makeMyVersionAction} onSubmit={() => setSubmitting(true)}>
              <input type="hidden" name="collectionId" value={collectionId} />
              <input type="hidden" name="youtubeId" value={youtubeId} />
              <input type="hidden" name="title" value={angle.title} />
              <input type="hidden" name="hook" value={angle.hook} />
              {bestOn && best?.state === "ready" ? (
                <>
                  <input type="hidden" name="best" value="1" />
                  <input type="hidden" name="bestPrice" value={best.price} />
                </>
              ) : null}
              <button className="angle" disabled={submitting}>
                <span className="font-semibold">{angle.title}</span>
                <span className="angle-hook">{angle.hook}</span>
              </button>
            </form>
          ))
        : null}
      {!pending ? (
        <div className="angles-foot">
          <button type="button" className="link-quiet" onClick={() => setRound((r) => r + 1)}>
            More angles
          </button>
          {angles && best && best.state !== "unavailable" ? (
            <button
              type="button"
              role="switch"
              aria-checked={bestOn && best.state === "ready"}
              className="angles-best"
              disabled={best.state !== "ready" || submitting}
              onClick={() => setBestOn(!bestOn)}
              title={best.state === "ready" ? "Best quality for the whole video" : BEST_NO_CREDITS}
            >
              Best · {best.state === "ready" ? <CreditPrice price={best.price} /> : BEST_NO_CREDITS}
              <span className="switch" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
