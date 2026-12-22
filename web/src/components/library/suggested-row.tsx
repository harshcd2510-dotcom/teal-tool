"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { refreshSuggestionsAction, trackChannelByIdAction } from "@/app/library/actions";
import { compactCount } from "@/lib/reference-library/collection-view";
import type { ChannelSearchResult } from "@/lib/reference-library/types";

const WEEK = 7 * 86_400_000;

export function SuggestedRow({
  collectionId,
  collectionName,
  initial,
  generatedAt,
  now,
}: {
  collectionId: string;
  collectionName: string;
  initial: ChannelSearchResult[];
  generatedAt: string | null;
  now: string;
}) {
  const [channels, setChannels] = useState(initial);
  const [tracked, setTracked] = useState<string[]>([]);
  const [resting, setResting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [noPlan, setNoPlan] = useState(false);
  const [lastGenerated, setLastGenerated] = useState(generatedAt);
  const [pending, start] = useTransition();
  const loadedOnce = useRef(false);
  const canRefresh =
    channels.length === 0 || !lastGenerated || new Date(now).getTime() - new Date(lastGenerated).getTime() >= WEEK;

  const load = () =>
    start(async () => {
      const out = await refreshSuggestionsAction(collectionId);
      setResting(out.status === "resting");
      setFailed(out.status === "error");
      setNoPlan(out.status === "no_plan");
      if (out.status === "ok" || out.status === "fresh") setLastGenerated(new Date().toISOString());
      if (out.channels.length) setChannels(out.channels);
    });

  useEffect(() => {
    if (loadedOnce.current || initial.length > 0) return;
    loadedOnce.current = true;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visible = channels.filter((c) => !tracked.includes(c.youtubeId));
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Suggested for {collectionName}</h2>
        {canRefresh ? (
          <button type="button" className="link-quiet" disabled={pending} onClick={load}>
            {pending ? "Finding…" : "Refresh"}
          </button>
        ) : null}
      </div>
      {pending && visible.length === 0 ? <p className="text-sm text-[var(--text-secondary)]">Teal is finding channels…</p> : null}
      {resting ? <p className="text-sm text-[var(--text-secondary)]">Search is resting today.</p> : null}
      {failed ? <p className="text-sm text-[var(--text-secondary)]">Couldn&apos;t find suggestions right now.</p> : null}
      {noPlan ? (
        <p className="text-sm text-[var(--text-secondary)]">
          Suggestions are turned off on this install.
        </p>
      ) : null}
      {!pending && !resting && !failed && !noPlan && visible.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">No suggestions yet.</p>
      ) : null}
      <div className="library-row">
        {visible.map((c) => {
          const subs = compactCount(c.subscriberCount);
          return (
            <article key={c.youtubeId} className="library-card">
              <div className="flex items-center gap-3">
                {c.thumbUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img referrerPolicy="no-referrer" src={c.thumbUrl} alt="" className="h-10 w-10 rounded-full object-cover" />
                ) : null}
                <div className="min-w-0">
                  <p className="truncate font-semibold">{c.title}</p>
                  <p className="truncate text-sm text-[var(--text-secondary)]">
                    {[c.handle, subs ? `${subs} subs` : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const out = await trackChannelByIdAction({ collectionId, youtubeId: c.youtubeId });
                    if (out.ok) setTracked((t) => [...t, c.youtubeId]);
                  })
                }
              >
                Track
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
