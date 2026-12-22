"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { addMessageChannelAction } from "@/app/context-actions";
import { searchChannelsAction, trackChannelByIdAction } from "@/app/library/actions";
import { compactCount } from "@/lib/reference-library/collection-view";
import type { ChannelSearchResult } from "@/lib/reference-library/types";

const MESSAGES = {
  capped: "No name searches left today. Paste a link or @handle instead.",
  resting: "Name search is busy today. Paste a link or @handle instead.",
  unavailable: "Channel search isn't connected yet",
  signed_out: "Sign in to track channels",
} as const;

export function TrackChannelSearch({
  collectionId,
  onDone,
}: {
  /**
   * A collection id, "my_channels" to create My channels on first use, or "message" to read the
   * channel for one message only (context chip) without adding it to Library.
   */
  collectionId: string;
  onDone: (added?: { itemId?: string; youtubeId?: string; title?: string | null }) => void;
}) {
  const messageOnly = collectionId === "message";
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ChannelSearchResult[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [searchesLeft, setSearchesLeft] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const latest = useRef(0);
  const q = query.trim();
  const searchable = q.length >= 3 || /^@[\w.-]{2,}$/.test(q);

  useEffect(() => {
    if (!searchable) return;
    const timer = setTimeout(() => {
      const request = ++latest.current;
      start(async () => {
        const out = await searchChannelsAction(q);
        if (request !== latest.current) return; // a newer query already answered
        if (out.status === "ok") {
          setResults(out.results);
          setMessage(out.results.length ? null : "No channels found");
          if (typeof out.searchesLeft === "number") setSearchesLeft(out.searchesLeft);
        } else {
          // Keep what's on screen; just explain why this query didn't run.
          setMessage(MESSAGES[out.status]);
        }
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [q, searchable]);

  return (
    <div className="space-y-2">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Paste a channel link or @handle"
        className="field w-full"
        aria-label="Find a channel"
      />
      {searchesLeft !== null ? (
        <p className="text-xs text-[var(--text-muted)]">{searchesLeft} name searches left today</p>
      ) : null}
      {searchable && pending ? <p className="text-sm text-[var(--text-secondary)]">Searching…</p> : null}
      {searchable && message ? <p className="text-sm text-[var(--text-secondary)]">{message}</p> : null}
      {searchable ? (
        <ul className="space-y-1">
          {results.map((r) => {
            const subs = compactCount(r.subscriberCount);
            return (
              <li key={r.youtubeId}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-[var(--bg-surface-hover)]"
                  onClick={() =>
                    start(async () => {
                      if (messageOnly) {
                        const out = await addMessageChannelAction(r.youtubeId);
                        if ("ok" in out) onDone({ youtubeId: out.youtubeId, title: out.title ?? r.title });
                        else setMessage(out.error);
                        return;
                      }
                      const out = await trackChannelByIdAction({ collectionId, youtubeId: r.youtubeId });
                      if (out.ok) onDone(out.itemId ? { itemId: out.itemId } : undefined);
                      else setMessage(out.error ?? "Couldn't track that channel");
                    })
                  }
                >
                  {r.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img referrerPolicy="no-referrer" src={r.thumbUrl} alt="" className="h-8 w-8 rounded-full object-cover" />
                  ) : null}
                  <span className="min-w-0 flex-1 truncate">
                    <strong>{r.title}</strong>{" "}
                    <span className="text-[var(--text-secondary)]">
                      {[r.handle, subs ? `${subs} subs` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="text-sm font-semibold text-[var(--accent-teal)]">{messageOnly ? "Use" : "Track"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
