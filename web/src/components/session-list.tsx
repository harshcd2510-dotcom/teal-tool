"use client";

import { useEffect, useRef, useState } from "react";
import { PlusIcon, useMenuDismiss } from "@/components/composer-parts";
import { relativeTime } from "@/lib/sessions/relative-time";
import { useNow } from "@/lib/sessions/use-now";

export type SessionItem = {
  id: string;
  title: string;
  preview: string;
  updatedAt: Date | string;
};

/**
 * Past chats / runs for one surface (Channel Doctor, a tool). New on top, search, and a row menu for
 * Rename / Delete. The parent owns the data; this owns only list UI state.
 */
export function SessionList({
  items,
  activeId,
  newLabel = "New chat",
  label = "Past chats",
  onNew,
  onSelect,
  onRename,
  onDelete,
  onSearch,
}: {
  items: SessionItem[];
  activeId: string | null;
  newLabel?: string;
  label?: string;
  onNew: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  /** Server search; omitted = filter titles locally. */
  onSearch?: (query: string) => Promise<SessionItem[]>;
}) {
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<{ query: string; rows: SessionItem[] } | null>(null);
  const now = useNow();
  const q = query.trim();

  useEffect(() => {
    if (!q || !onSearch) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void onSearch(q).then((rows) => {
        if (live) setRemote({ query: q, rows });
      });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [q, onSearch]);

  // Local title match right away; the server's match (titles + messages) replaces it when it lands.
  const needle = q.toLowerCase();
  const found = !q
    ? null
    : remote?.query === q
      ? remote.rows
      : items.filter((item) => `${item.title} ${item.preview}`.toLowerCase().includes(needle));
  const rows = found ?? items;

  return (
    <nav className="session-rail" aria-label={label}>
      <button type="button" className="session-new" onClick={onNew}>
        <PlusIcon /> {newLabel}
      </button>
      {items.length > 0 ? (
        <input
          type="search"
          className="session-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search"
          aria-label={`Search ${label.toLowerCase()}`}
        />
      ) : null}
      <ul className="session-list">
        {rows.map((item) => (
          <SessionRow
            key={item.id}
            item={item}
            active={item.id === activeId}
            when={now ? relativeTime(item.updatedAt, now) : ""}
            onSelect={onSelect}
            onRename={onRename}
            onDelete={onDelete}
          />
        ))}
        {found && rows.length === 0 ? <li className="session-none">No matches</li> : null}
        {items.length === 0 ? <li className="session-none">Nothing saved yet.</li> : null}
      </ul>
    </nav>
  );
}

function SessionRow({
  item,
  active,
  when,
  onSelect,
  onRename,
  onDelete,
}: {
  item: SessionItem;
  active: boolean;
  when: string;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.title);
  const menuRef = useRef<HTMLLIElement>(null);
  useMenuDismiss(menuRef, menuOpen, () => {
    setMenuOpen(false);
    setConfirming(false);
  });

  async function saveTitle() {
    const title = draft.trim();
    setEditing(false);
    if (title && title !== item.title) await onRename(item.id, title);
  }

  return (
    <li ref={menuRef} className={`session-row${active ? " is-active" : ""}${menuOpen ? " is-menu" : ""}`}>
      {editing ? (
        <input
          className="session-rename"
          value={draft}
          maxLength={60}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          aria-label="Chat name"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void saveTitle()}
          onKeyDown={(event) => {
            if (event.key === "Enter") void saveTitle();
            if (event.key === "Escape") {
              setDraft(item.title);
              setEditing(false);
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="session-open"
          aria-current={active ? "true" : undefined}
          onClick={() => onSelect(item.id)}
        >
          <span className="session-top">
            <span className="session-title">{item.title}</span>
            <time className="session-when" dateTime={new Date(item.updatedAt).toISOString()}>
              {when}
            </time>
          </span>
          {item.preview ? <span className="session-preview">{item.preview}</span> : null}
        </button>
      )}
      <div className="session-menu-wrap">
        <button
          type="button"
          className="session-more"
          aria-label={`More for ${item.title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
      </div>
      {menuOpen ? (
        <div className="session-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setMenuOpen(false);
              setDraft(item.title);
              setEditing(true);
            }}
          >
            Rename
          </button>
          <button
            type="button"
            role="menuitem"
            className={`menu-item${confirming ? " is-danger" : ""}`}
            onClick={() => {
              if (!confirming) {
                setConfirming(true);
                return;
              }
              setMenuOpen(false);
              setConfirming(false);
              void onDelete(item.id);
            }}
          >
            {confirming ? "Delete for good" : "Delete"}
          </button>
        </div>
      ) : null}
    </li>
  );
}
