"use client";

import { useMemo, useState } from "react";
import {
  sortAndFilterVideos,
  type CollectionView,
  type VideoFilter,
  type VideoSort,
} from "@/lib/reference-library/collection-view";
import { MY_CHANNELS_EXPLAINER, type ChannelSearchResult } from "@/lib/reference-library/types";
import { AskDrawer } from "./ask-drawer";
import { ChannelCard } from "./channel-card";
import { SuggestedRow } from "./suggested-row";
import { VideoCard } from "./video-card";

type Tab = "breakouts" | "videos" | "channels";
const TABS: Array<[Tab, string]> = [
  ["breakouts", "Breakouts"],
  ["videos", "Videos"],
  ["channels", "Channels"],
];
const GRID = "grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]";

export function CollectionViews({
  collectionId,
  collectionName,
  view,
  suggestions,
  dataConnected,
  now,
  isMyChannels = false,
}: {
  collectionId: string;
  collectionName: string;
  view: CollectionView;
  suggestions: { channels: ChannelSearchResult[]; generatedAt: string | null };
  dataConnected: boolean;
  now: string;
  /** My channels holds the creator's own channels, so it shows no suggestions of others. */
  isMyChannels?: boolean;
}) {
  const [tab, setTab] = useState<Tab>(view.channels.length === 0 ? "channels" : "breakouts");
  const [askOpen, setAskOpen] = useState(false);
  const [sort, setSort] = useState<VideoSort>("breakout");
  const [filter, setFilter] = useState<VideoFilter>({ format: "all", days: null });
  const videos = useMemo(
    () => sortAndFilterVideos(view.videos, sort, filter, new Date(now)),
    [view.videos, sort, filter, now],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="lib-tabs" role="group" aria-label="View">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
              {label}
              {id === "breakouts" && view.breakouts.length ? <span className="lib-tab-count">{view.breakouts.length}</span> : null}
            </button>
          ))}
        </div>
        <button type="button" className="btn-secondary ml-auto" onClick={() => setAskOpen(true)}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z" />
          </svg>
          Ask Teal
        </button>
      </div>

      {tab === "breakouts" ? (
        view.breakouts.length ? (
          <div className={GRID}>
            {view.breakouts.map((video) => (
              <VideoCard key={video.youtubeId} video={video} collectionId={collectionId} now={now} />
            ))}
          </div>
        ) : (
          <p className="library-empty">
            {!dataConnected
              ? "Channel data isn't connected yet"
              : view.channels.length === 0
                ? "Track a few channels to see what breaks out"
                : "No breakouts yet"}
            {view.videos.length ? (
              <>
                {" · "}
                <button type="button" className="link-quiet" onClick={() => setTab("videos")}>
                  See all videos
                </button>
              </>
            ) : null}
          </p>
        )
      ) : null}

      {tab === "videos" ? (
        <>
          <div className="flex flex-wrap gap-2">
            <label className="pill">
              <select value={sort} onChange={(e) => setSort(e.target.value as VideoSort)} aria-label="Sort">
                <option value="breakout">Breakout</option>
                <option value="newest">Newest</option>
                <option value="views">Most viewed</option>
              </select>
              <span aria-hidden="true">▾</span>
            </label>
            <label className="pill">
              <select
                value={filter.format}
                onChange={(e) => setFilter((f) => ({ ...f, format: e.target.value as VideoFilter["format"] }))}
                aria-label="Format"
              >
                <option value="all">Long + Shorts</option>
                <option value="long">Long</option>
                <option value="short">Shorts</option>
              </select>
              <span aria-hidden="true">▾</span>
            </label>
            <label className="pill">
              <select
                value={filter.days ?? ""}
                onChange={(e) =>
                  setFilter((f) => ({ ...f, days: e.target.value ? (Number(e.target.value) as 7 | 30 | 90) : null }))
                }
                aria-label="Published"
              >
                <option value="">All time</option>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
              </select>
              <span aria-hidden="true">▾</span>
            </label>
          </div>
          {videos.length ? (
            <div className={GRID}>
              {videos.map((video) => (
                <VideoCard key={video.youtubeId} video={video} collectionId={collectionId} now={now} />
              ))}
            </div>
          ) : (
            <p className="library-empty">No videos match</p>
          )}
        </>
      ) : null}

      {tab === "channels" ? (
        <div className="space-y-8">
          {view.channels.length ? (
            <div className="lib-channel-grid">
              {view.channels.map((channel) => (
                <ChannelCard key={channel.itemId} channel={channel} collectionId={collectionId} />
              ))}
            </div>
          ) : (
            <p className="library-empty">{isMyChannels ? MY_CHANNELS_EXPLAINER : "No channels yet"}</p>
          )}
          {dataConnected && !isMyChannels ? (
            <SuggestedRow
              collectionId={collectionId}
              collectionName={collectionName}
              initial={suggestions.channels}
              generatedAt={suggestions.generatedAt}
              now={now}
            />
          ) : null}
        </div>
      ) : null}

      {askOpen ? (
        <AskDrawer collectionId={collectionId} collectionName={collectionName} onClose={() => setAskOpen(false)} />
      ) : null}
    </div>
  );
}
