"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { rememberContextPickAction } from "@/app/context-actions";
import { Icon, MenuText } from "@/components/composer-parts";
import { MENU_HINTS } from "@/lib/help/copy";
import { TrackChannelSearch } from "@/components/library/track-channel-search";
import type { ContextRecentPick } from "@/lib/reference-library/context-chip";

/**
 * Channel context (channel context spec §6), inside the composer's + menu:
 * which channels Teal reads with this message. The default (My channels) stays quiet; only a
 * different pick shows as a chip in the bar. Posts `contextCollectionId`, `contextItemId` or (a
 * channel added just for this message) `contextYoutubeId`; the server trims any pick to 5 channels
 * and 12 videos, so a big collection costs the same as a small one. Recent picks live on the account.
 */

export type ContextChipCollection = { id: string; name: string; role: string | null };
export type ContextChipChannel = { id: string; title: string; collectionIds: string[] };
type LibraryPick = ContextRecentPick;
/** `message`: a channel read for one message only; `id` is its YouTube channel id. */
export type ContextPick = LibraryPick | { kind: "message"; id: string; title: string } | null;

const RECENT_MAX = 3;
const MORE_MAX = 8;
const MY_CHANNELS_PREVIEW = 3;
const MESSAGE_TARGET = "message";

export type ChannelContext = ReturnType<typeof useChannelContext>;

/** The pick, its label, and whether it is still the quiet default. */
export function useChannelContext({
  collections,
  channels,
  recent = [],
  allowMessageOnly = true,
}: {
  collections: ContextChipCollection[];
  channels: ContextChipChannel[];
  /** The account's recent picks, newest first. */
  recent?: ContextRecentPick[];
  /** Offer "Just this message" under Add a new channel (off for Produce, whose references stay on the video). */
  allowMessageOnly?: boolean;
}) {
  const myChannels = collections.find((row) => row.role === "my_channels") ?? null;
  const mine = myChannels ? channels.filter((row) => row.collectionIds.includes(myChannels.id)) : [];
  // Default: My channels when it has an entry, otherwise none.
  const initial: ContextPick = myChannels && mine.length > 0 ? { kind: "collection", id: myChannels.id } : null;
  const [pick, setPick] = useState<ContextPick>(initial);
  const [recentPicks, setRecentPicks] = useState<LibraryPick[]>(recent);
  const label = useMemo(() => {
    if (!pick) return "No channels";
    if (pick.kind === "message") return `${pick.title} · this message`;
    if (pick.kind === "channel") return channels.find((row) => row.id === pick.id)?.title ?? "A channel";
    const collection = collections.find((row) => row.id === pick.id);
    if (!collection) return "No channels";
    if (collection.role === "my_channels") return "My channels";
    const n = channels.filter((row) => row.collectionIds.includes(collection.id)).length;
    return `${collection.name} · ${n} channel${n === 1 ? "" : "s"}`;
  }, [pick, channels, collections]);
  const isDefault = (pick?.kind ?? null) === (initial?.kind ?? null) && (pick?.id ?? null) === (initial?.id ?? null);
  const choose = (next: ContextPick) => {
    setPick(next);
    if (next && next.kind !== "message") {
      const row = { kind: next.kind, id: next.id };
      setRecentPicks((prev) => [row, ...prev.filter((item) => item.id !== row.id)].slice(0, RECENT_MAX));
      void rememberContextPickAction(row);
    }
  };
  return {
    collections,
    channels,
    myChannels,
    mine,
    pick,
    label,
    isDefault,
    choose,
    recentPicks,
    allowMessageOnly,
    reset: () => setPick(initial),
    clearMessage: () => setPick((current) => (current?.kind === "message" ? initial : current)),
  };
}

/** The hidden fields that carry the pick with the form. */
export function ChannelContextFields({ context, form }: { context: ChannelContext; form?: string }) {
  const { pick, clearMessage } = context;
  const ref = useRef<HTMLSpanElement>(null);
  // A "just this message" channel clears once its message is sent.
  useEffect(() => {
    const owner = form ? document.getElementById(form) : ref.current?.closest("form");
    if (!owner || pick?.kind !== "message") return;
    const clear = () => setTimeout(clearMessage, 0);
    owner.addEventListener("submit", clear);
    return () => owner.removeEventListener("submit", clear);
  }, [form, pick, clearMessage]);
  return (
    <span ref={ref} hidden>
      {pick?.kind === "collection" ? <input type="hidden" name="contextCollectionId" value={pick.id} form={form} /> : null}
      {pick?.kind === "channel" ? <input type="hidden" name="contextItemId" value={pick.id} form={form} /> : null}
      {pick?.kind === "message" ? <input type="hidden" name="contextYoutubeId" value={pick.id} form={form} /> : null}
    </span>
  );
}

/** The + menu row that opens the channel picker. */
export function ChannelContextMenuRow({ context, onOpen }: { context: ChannelContext; onOpen: () => void }) {
  return (
    <button type="button" role="menuitem" className="menu-item" onClick={onOpen}>
      <Icon name="channel" /> <MenuText label="Add channel" hint={MENU_HINTS.channels} />{" "}
      <span className="menu-meta">{context.label} ›</span>
    </button>
  );
}

/** A quiet chip in the bar, only when the pick is not the default. */
export function ChannelContextChip({ context }: { context: ChannelContext }) {
  if (context.isDefault) return null;
  return (
    <span className="chip chip-context">
      <span>{context.pick ? context.label : "No channels"}</span>
      <button type="button" aria-label="Back to the default channels" onClick={context.reset}>
        ×
      </button>
    </span>
  );
}

/** The picker, shown as a view inside the + menu. `onBack` returns to the main menu. */
export function ChannelContextPanel({
  context,
  onBack,
  onDone,
  signedIn = true,
}: {
  context: ChannelContext;
  onBack: () => void;
  /** Called after a pick, to close the menu. */
  onDone: () => void;
  signedIn?: boolean;
}) {
  const router = useRouter();
  const { collections, channels, myChannels, mine, pick, recentPicks, allowMessageOnly } = context;
  const [view, setView] = useState<"main" | "more" | "add">("main");
  const [query, setQuery] = useState("");
  const [addTarget, setAddTarget] = useState<string>(myChannels?.id ?? "my_channels");

  const choose = (next: ContextPick) => {
    context.choose(next);
    setView("main");
    onDone();
  };
  const nameOf = (row: LibraryPick) =>
    row.kind === "collection"
      ? collections.find((c) => c.id === row.id)?.name
      : channels.find((c) => c.id === row.id)?.title;
  const shown = new Set([myChannels?.id, ...mine.slice(0, MY_CHANNELS_PREVIEW).map((row) => row.id)]);
  const recent = recentPicks.filter((row) => !shown.has(row.id) && nameOf(row));
  const q = query.trim().toLowerCase();
  const more = [
    ...collections.map((row) => ({ kind: "collection" as const, id: row.id, name: row.name, meta: "Collection" })),
    ...channels.map((row) => ({ kind: "channel" as const, id: row.id, name: row.title, meta: "Channel" })),
  ]
    .filter((row) => !q || row.name.toLowerCase().includes(q))
    .slice(0, MORE_MAX);

  const item = (row: LibraryPick, text: string, meta?: string, sub = false) => (
    <button
      key={`${row.kind}:${row.id}`}
      type="button"
      role="menuitemradio"
      aria-checked={pick?.kind === row.kind && pick.id === row.id}
      className={`menu-item${sub ? " is-sub" : ""}`}
      onClick={() => choose(row)}
    >
      <Icon name={row.kind === "collection" ? "library" : "channel"} />
      <span className="truncate">{text}</span>
      {meta ? <span className="menu-meta">{meta}</span> : null}
    </button>
  );

  return (
    // Enter in a search box must not submit the surrounding composer form.
    <div
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
      }}
    >
      {view === "main" ? (
        <>
          <button type="button" className="menu-head" onClick={onBack}>
            ‹ Channels Teal reads
          </button>
          {myChannels ? item({ kind: "collection", id: myChannels.id }, "My channels", mine.length ? String(mine.length) : "Empty") : null}
          {mine.slice(0, MY_CHANNELS_PREVIEW).map((row) => item({ kind: "channel", id: row.id }, row.title, undefined, true))}
          {recent.length > 0 ? (
            <>
              <hr />
              <p className="menu-head">Recent</p>
              {recent.map((row) => item(row, nameOf(row)!, row.kind === "collection" ? "Collection" : undefined))}
            </>
          ) : null}
          <hr />
          <button type="button" className="menu-item" onClick={() => setView("more")}>
            <Icon name="search" /> More… <span className="menu-meta">Search</span>
          </button>
          {signedIn ? (
            <button type="button" className="menu-item" onClick={() => setView("add")}>
              <Icon name="link" /> Add a new channel
            </button>
          ) : null}
          {pick ? (
            <button type="button" className="menu-item" onClick={() => choose(null)}>
              <Icon name="off" /> No channels
            </button>
          ) : null}
        </>
      ) : null}
      {view === "more" ? (
        <>
          <button type="button" className="menu-head" onClick={() => setView("main")}>
            ‹ Channels and collections
          </button>
          <input
            autoFocus
            className="field w-full mb-1"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your Library"
            aria-label="Search your collections and channels"
          />
          {more.length === 0 ? <p className="menu-head">Nothing matches</p> : more.map((row) => item(row, row.name, row.meta))}
        </>
      ) : null}
      {view === "add" ? (
        <div className="space-y-2 p-1">
          <button type="button" className="menu-head" onClick={() => setView("main")}>
            ‹ Add a new channel
          </button>
          <label className="menu-head" htmlFor="context-add-target">
            Add to{" "}
            <select id="context-add-target" value={addTarget} onChange={(e) => setAddTarget(e.target.value)}>
              <option value={myChannels?.id ?? "my_channels"}>My channels</option>
              {collections
                .filter((row) => row.role !== "my_channels")
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              {allowMessageOnly ? <option value={MESSAGE_TARGET}>Just this message</option> : null}
            </select>
          </label>
          <TrackChannelSearch
            collectionId={addTarget}
            onDone={(added) => {
              if (added?.youtubeId) {
                // Nothing was saved to Library, so there is nothing to refresh.
                choose({ kind: "message", id: added.youtubeId, title: added.title ?? "A channel" });
                return;
              }
              if (added?.itemId) choose({ kind: "channel", id: added.itemId });
              else onDone();
              router.refresh();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
