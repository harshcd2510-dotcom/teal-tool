"use client";

import { useState } from "react";
import { deleteCollectionAction, renameCollectionAction } from "@/app/library/actions";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { TrackChannelSearch } from "./track-channel-search";

export function CollectionHeader({
  collection,
  avatars,
  dataConnected,
  stats,
}: {
  collection: { id: string; name: string; role: "my_channels" | null };
  avatars: string[];
  dataConnected: boolean;
  stats: { channels: number; videos: number; breakouts: number };
}) {
  const [tracking, setTracking] = useState(false);
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  return (
    <header className="lib-head">
      <Breadcrumbs items={[{ label: "Library", href: "/library" }, { label: collection.name }]} />
      <div className="lib-head-row">
        {avatars.length ? (
          <div className="library-avatars is-lg" aria-hidden="true">
            {avatars.slice(0, 4).map((src) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img referrerPolicy="no-referrer" key={src} src={src} alt="" />
            ))}
          </div>
        ) : null}
        {renaming ? (
          <form
            action={async (fd) => {
              await renameCollectionAction(null, fd);
              setRenaming(false);
            }}
            className="flex gap-2"
          >
            <input type="hidden" name="collectionId" value={collection.id} />
            <input name="name" defaultValue={collection.name} className="field" autoFocus aria-label="Collection name" />
            <button className="btn-secondary">Save</button>
          </form>
        ) : (
          <div className="min-w-0">
            <h1>{collection.name}</h1>
            <p className="lib-head-stats">
              {[
                `${stats.channels} channel${stats.channels === 1 ? "" : "s"}`,
                stats.videos ? `${stats.videos} videos` : null,
                stats.breakouts ? `${stats.breakouts} breakout${stats.breakouts === 1 ? "" : "s"}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          {dataConnected ? (
            <button type="button" className="btn-primary" onClick={() => setTracking((t) => !t)}>
              {collection.role === "my_channels" ? "+ Add channel" : "+ Track channel"}
            </button>
          ) : null}
          {collection.role === "my_channels" ? null : (
          <div className="relative">
            <button
              type="button"
              aria-label="Collection options"
              aria-expanded={menu}
              className="btn-secondary"
              onClick={() => setMenu((m) => !m)}
            >
              ⋯
            </button>
            {menu ? (
              <div className="library-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    setRenaming(true);
                    setMenu(false);
                  }}
                >
                  Rename
                </button>
                <form action={deleteCollectionAction}>
                  <input type="hidden" name="collectionId" value={collection.id} />
                  <button role="menuitem" className="menu-item text-[var(--accent-red)]">
                    Delete
                  </button>
                </form>
              </div>
            ) : null}
          </div>
          )}
        </div>
      </div>
      {tracking ? <TrackChannelSearch collectionId={collection.id} onDone={() => setTracking(false)} /> : null}
    </header>
  );
}
