"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { pinDiscoveredAction, promoteThumbnailStyleAction } from "@/app/library/actions";
import { compactCount, type CollectionVideo } from "@/lib/reference-library/collection-view";
import { AnglesPanel } from "./angles-panel";
import { ReadingChip } from "./reading-chip";

function duration(s: number | null) {
  if (!s) return null;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

function age(iso: string | null, nowIso: string) {
  if (!iso) return null;
  const days = Math.floor((new Date(nowIso).getTime() - new Date(iso).getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  if (days < 30) return `${Math.floor(days / 7)} wk ago`;
  if (days < 365) return `${Math.floor(days / 30)} mo ago`;
  return `${Math.floor(days / 365)} yr ago`;
}

const LIKE = [
  ["thumbnail", "Thumbnails like this"],
  ["title", "Titles like this"],
  ["format", "Format like this"],
] as const;

export function VideoCard({ video, collectionId, now }: { video: CollectionVideo; collectionId: string; now: string }) {
  const [anglesOpen, setAnglesOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pinned, setPinned] = useState(Boolean(video.pinnedItemId));
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const views = compactCount(video.viewCount);
  const length = duration(video.durationS);

  return (
    <article className="video-card">
      <a href={video.url} target="_blank" rel="noreferrer" className="video-card-thumb">
        {video.thumbUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img referrerPolicy="no-referrer" src={video.thumbUrl} alt="" loading="lazy" />
        ) : null}
        {length ? <span className="video-card-duration">{length}</span> : null}
      </a>
      <div className="video-card-meta">
        {video.channelThumbUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img referrerPolicy="no-referrer" src={video.channelThumbUrl} alt="" />
        ) : (
          <span />
        )}
        <div className="min-w-0">
          <p className="video-card-title">{video.title}</p>
          <p className="video-card-sub">
            {[video.channelTitle, views ? `${views} views` : null, age(video.publishedAt, now)].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="relative">
          <button
            type="button"
            aria-label="More"
            aria-expanded={menuOpen}
            className="dots-btn"
            onClick={() => setMenuOpen((open) => !open)}
          >
            ⋯
          </button>
          {menuOpen ? (
            <div className="library-menu" role="menu">
              {LIKE.map(([aspect, label]) => (
                <Link
                  key={aspect}
                  role="menuitem"
                  className="menu-item"
                  href={`/?ref=${encodeURIComponent(video.youtubeId)}&collection=${encodeURIComponent(collectionId)}&like=${aspect}`}
                >
                  {label}
                </Link>
              ))}
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                disabled={pending || pinned}
                onClick={() =>
                  start(async () => {
                    const out = await pinDiscoveredAction({ collectionId, youtubeId: video.youtubeId });
                    if (out.ok) setPinned(true);
                    setMenuOpen(false);
                  })
                }
              >
                {pinned ? "Pinned" : "Pin"}
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const fd = new FormData();
                    if (video.pinnedItemId) fd.set("itemId", video.pinnedItemId);
                    else fd.set("youtubeId", video.youtubeId);
                    const out = await promoteThumbnailStyleAction(null, fd);
                    setNote(out.error ?? "Saved to Identity");
                    setMenuOpen(false);
                  })
                }
              >
                Save thumbnail to Identity
              </button>
              <a role="menuitem" className="menu-item" href={video.url} target="_blank" rel="noreferrer">
                Open on YouTube
              </a>
            </div>
          ) : null}
        </div>
      </div>
      {note ? <p className="text-sm text-[var(--text-secondary)]">{note}</p> : null}
      {anglesOpen ? (
        <AnglesPanel collectionId={collectionId} youtubeId={video.youtubeId} onClose={() => setAnglesOpen(false)} />
      ) : (
        <div className="video-card-foot">
          <ReadingChip reading={video.reading} />
          <button type="button" className="video-card-make" onClick={() => setAnglesOpen(true)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
            </svg>
            Make my version
          </button>
        </div>
      )}
    </article>
  );
}
