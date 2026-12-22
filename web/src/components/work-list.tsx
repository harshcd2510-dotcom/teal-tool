"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { PlusIcon, useMenuDismiss } from "@/components/composer-parts";
import { ChannelDoctor } from "@/components/channel-doctor";
import { ToolIcon, TOOL_TINT } from "@/components/tool-icon";
import { relativeTime } from "@/lib/sessions/relative-time";
import { useNow } from "@/lib/sessions/use-now";
import { TOOLS, TOOL_SLUGS } from "@/lib/tools";
import { filterWork, workFilterCounts, type WorkFilter, type WorkItem } from "@/lib/work/feed";

/** Keep `?type=` and `?q=` shareable without re-rendering the page. */
function syncParams(filter: WorkFilter | null, query: string) {
  const url = new URL(window.location.href);
  if (filter) url.searchParams.set("type", filter);
  else url.searchParams.delete("type");
  if (query.trim()) url.searchParams.set("q", query.trim());
  else url.searchParams.delete("q");
  window.history.replaceState(null, "", url);
}

export function WorkList({
  items,
  initialFilter,
  initialQuery,
}: {
  items: WorkItem[];
  initialFilter: WorkFilter | null;
  initialQuery: string;
}) {
  const [filter, setFilter] = useState(initialFilter);
  const [query, setQuery] = useState(initialQuery);
  const [newOpen, setNewOpen] = useState(false);
  const now = useNow();
  const newRef = useRef<HTMLDivElement>(null);
  useMenuDismiss(newRef, newOpen, () => setNewOpen(false));

  useEffect(() => syncParams(filter, query), [filter, query]);

  const chips = useMemo(() => workFilterCounts(items, filter), [items, filter]);
  const shown = useMemo(() => filterWork(items, { filter, query }), [items, filter, query]);

  return (
    <div className="work">
      <div className="work-bar">
        <div className="work-chips" role="tablist" aria-label="Show">
          <button type="button" role="tab" aria-selected={!filter} className="work-chip" onClick={() => setFilter(null)}>
            All
          </button>
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={filter === chip.id}
              className="work-chip"
              onClick={() => setFilter(filter === chip.id ? null : chip.id)}
            >
              {chip.label}
              <span className="work-chip-count">{chip.count}</span>
            </button>
          ))}
        </div>
        <div className="work-tools">
          <input
            type="search"
            className="session-search work-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search your work"
            aria-label="Search your work"
          />
          <div className="work-new" ref={newRef}>
            <button
              type="button"
              className="btn-primary"
              aria-haspopup="menu"
              aria-expanded={newOpen}
              onClick={() => setNewOpen(!newOpen)}
            >
              <PlusIcon /> New
            </button>
            {newOpen ? (
              <div className="composer-menu work-new-menu" role="menu">
                <Link role="menuitem" className="menu-item" href="/">
                  New Video
                </Link>
                <Link role="menuitem" className="menu-item" href="/analytics?chat=new&view=full#channel-doctor">
                  Chat with Channel Doctor
                </Link>
                <hr />
                {TOOL_SLUGS.map((slug) => (
                  <Link key={slug} role="menuitem" className="menu-item" href={`/tools/${slug}`}>
                    <span className={`work-tool-dot ${TOOL_TINT[slug]}`}>
                      <ToolIcon slug={slug} size={14} />
                    </span>
                    {TOOLS[slug].title}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {shown.length > 0 ? (
        <ul className="work-list">
          {shown.map((item) => (
            <li key={item.key}>
              <Link href={item.href} className="work-row">
                <WorkMark item={item} />
                <span className="work-main">
                  <span className="work-title">{item.title}</span>
                  <span className="work-detail">
                    <span className="work-kind">{kindLabel(item)}</span>
                    {item.detail ? <span className="work-snippet">{item.detail}</span> : null}
                  </span>
                </span>
                <time className="work-when" dateTime={item.updatedAt}>
                  {now ? relativeTime(item.updatedAt, now) : ""}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="work-empty">
          {query.trim()
            ? "Nothing matches."
            : filter
              ? `No ${chips.find((chip) => chip.id === filter)?.label ?? "work"} yet.`
              : "Nothing yet. Start a Video, a chat or a tool with New."}
        </p>
      )}
    </div>
  );
}

function kindLabel(item: WorkItem): string {
  if (item.kind === "video") return "Video";
  if (item.kind === "doctor") return "Channel Doctor";
  return item.tool ? TOOLS[item.tool].title : "Tool";
}

function WorkMark({ item }: { item: WorkItem }) {
  const [failed, setFailed] = useState(false);
  if (item.kind === "doctor") {
    return (
      <span className="work-mark is-doctor" aria-hidden="true">
        <ChannelDoctor size={30} />
      </span>
    );
  }
  if (item.kind === "tool" && item.tool) {
    return (
      <span className={`work-mark ${TOOL_TINT[item.tool]}`} aria-hidden="true">
        <ToolIcon slug={item.tool} size={20} />
      </span>
    );
  }
  return (
    <span className="work-mark is-video" aria-hidden="true">
      {item.thumbUrl && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.thumbUrl} alt="" onError={() => setFailed(true)} />
      ) : (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m10 9 5 3-5 3Z" />
        </svg>
      )}
    </span>
  );
}
