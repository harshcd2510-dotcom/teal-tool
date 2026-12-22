"use client";

import { useEffect, useRef, useState } from "react";
import { refreshTrackedChannelAction, removeFromCollectionAction } from "@/app/library/actions";
import { compactCount, type CollectionChannel } from "@/lib/reference-library/collection-view";

function Stat({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="lib-stat">
      <span>{label}</span>
      <strong>{value ?? "–"}</strong>
    </div>
  );
}

export function ChannelCard({ channel, collectionId }: { channel: CollectionChannel; collectionId: string }) {
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const onDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menu]);
  const usual = compactCount(channel.usualLong ?? channel.usualShort);
  return (
    <article className="lib-channel">
      <div className="lib-channel-head">
        {channel.thumbUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img referrerPolicy="no-referrer" src={channel.thumbUrl} alt="" />
        ) : (
          <span className="lib-channel-avatar" />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="truncate">{channel.title}</h3>
          <p className="truncate">{channel.handle ?? (channel.subscriberCount == null ? "Loading channel…" : "")}</p>
        </div>
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            aria-label="Channel options"
            aria-expanded={menu}
            className="dots-btn"
            onClick={() => setMenu((open) => !open)}
          >
            ⋯
          </button>
          {menu ? (
            <div className="library-menu" role="menu">
              <form action={refreshTrackedChannelAction}>
                <input type="hidden" name="itemId" value={channel.itemId} />
                <button role="menuitem" className="menu-item">Refresh</button>
              </form>
              {channel.url ? (
                <a role="menuitem" className="menu-item" href={channel.url} target="_blank" rel="noreferrer">
                  Open on YouTube
                </a>
              ) : null}
              <form action={removeFromCollectionAction}>
                <input type="hidden" name="itemId" value={channel.itemId} />
                <input type="hidden" name="collectionId" value={collectionId} />
                <button role="menuitem" className="menu-item text-[var(--accent-red)]">Remove</button>
              </form>
            </div>
          ) : null}
        </div>
      </div>
      <div className="lib-stats">
        <Stat label="Subscribers" value={compactCount(channel.subscriberCount)} />
        <Stat label={channel.usualLong == null && channel.usualShort != null ? "Usual (Shorts)" : "Usual views"} value={usual} />
        <Stat label="Breakouts" value={String(channel.breakoutCount)} />
      </div>
    </article>
  );
}
