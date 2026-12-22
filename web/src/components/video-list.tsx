"use client";
import Link from "next/link";
import { useState } from "react";
import type { VideoListItem } from "@/lib/videos/list";
import { libraryStatusForVideo } from "@/lib/videos/produce-progress";

function formatVideoWhen(updatedAt: Date) {
  return `${new Date(updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
}
function Preview({ item }: { item: VideoListItem }) {
  const [failed, setFailed] = useState(false);
  const url =
    item.thumbnailUrl ??
    (item.youtubeVideoId
      ? `https://i.ytimg.com/vi/${encodeURIComponent(item.youtubeVideoId)}/mqdefault.jpg`
      : null);
  return (
    <div className="video-preview">
      {url && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" onError={() => setFailed(true)} />
      ) : (
        <div className="preview-placeholder">
          <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          >
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="m10 9 5 3-5 3Z" />
          </svg>
          {failed || item.thumbnailStored ? <span>Preview unavailable</span> : null}
        </div>
      )}
    </div>
  );
}
function StatusPill({ text }: { text: string }) {
  const tone = /^Published/.test(text)
    ? "is-done"
    : /^Ready/.test(text)
      ? "is-ready"
      : /…|Building|researching/.test(text)
        ? "is-busy"
        : "";
  return <span className={`status-pill ${tone}`}>{text}</span>;
}
export function VideoList({
  items,
  density,
}: {
  items: VideoListItem[];
  density: "home" | "videos";
}) {
  const [category, setCategory] = useState("production");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const filtered = items.filter(
    (item) =>
      (density === "home" ||
        (category === "published"
          ? Boolean(item.youtubeVideoId)
          : !item.youtubeVideoId)) &&
      `${item.topicInput} ${item.chosenTitle ?? ""}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  if (sort === "title")
    filtered.sort((a, b) =>
      (a.chosenTitle ?? a.topicInput).localeCompare(
        b.chosenTitle ?? b.topicInput,
      ),
    );
  const dense =
    density === "videos" && (category === "published" || filtered.length > 6);
  return (
    <div className="space-y-6">
      {density === "videos" && (
        <>
          <div
            className="section-tabs"
            role="tablist"
            aria-label="Video status"
          >
            {[
              ["production", "In progress"],
              ["published", "Published"],
            ].map(([id, label]) => (
              <button
                type="button"
                role="tab"
                aria-selected={category === id}
                key={id}
                onClick={() => setCategory(id)}
              >
                {label}{" "}
                <span className="text-[var(--text-muted)] ml-2">
                  {
                    items.filter((x) =>
                      id === "published" ? x.youtubeVideoId : !x.youtubeVideoId,
                    ).length
                  }
                </span>
              </button>
            ))}
          </div>
          <div className="video-filters">
            <input
              className="field"
              type="search"
              aria-label="Search Videos"
              placeholder="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              aria-label="Sort Videos"
              className="btn-secondary"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="recent">Recently updated</option>
              <option value="title">Title A–Z</option>
            </select>
          </div>
        </>
      )}
      {filtered.length === 0 ? (
        <div className="empty-state">
          <h2>
            {query
              ? "No matching Videos"
              : category === "published"
                ? "Nothing published yet"
                : "No videos yet"}
          </h2>
          <p>
            {query
              ? "Try another title."
              : category === "published"
                ? "Match a finished Video to YouTube from its Kit."
                : "Start with an idea on Home."}
          </p>
          {query ? (
            <button className="btn-secondary" onClick={() => setQuery("")}>
              Clear search
            </button>
          ) : (
            <Link href="/" className="btn-primary">
              Create a Video →
            </Link>
          )}
        </div>
      ) : (
        <ul className={dense ? "" : "video-grid"}>
          {filtered.slice(0, density === "home" ? 3 : undefined).map((item) => (
            <li key={item.id} className="video-entry">
              <Link
                href={`/videos/${item.id}${item.youtubeVideoId ? "?tab=results" : ""}`}
                className={dense ? "video-dense" : "block"}
              >
                <Preview item={item} />
                <div>
                  <h3>{item.chosenTitle ?? item.topicInput}</h3>
                  <div className="video-meta">
                    <StatusPill
                      text={item.youtubeVideoId ? "Published" : libraryStatusForVideo(item)}
                    />
                    {dense ? null : <span>{formatVideoWhen(item.updatedAt)}</span>}
                  </div>
                </div>
                {dense ? <p>{formatVideoWhen(item.updatedAt)}</p> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
