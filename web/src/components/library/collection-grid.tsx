import Link from "next/link";
import type { CollectionCardData } from "@/lib/reference-library/load-collection";
import { NewCollectionCard } from "./new-collection-form";

function Cover({ covers, avatars }: { covers: string[]; avatars: string[] }) {
  if (covers.length === 0) {
    return (
      <div className="lib-cover is-empty" aria-hidden="true">
        {avatars.length ? (
          <div className="library-avatars is-lg">
            {avatars.map((src) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img referrerPolicy="no-referrer" key={src} src={src} alt="" />
            ))}
          </div>
        ) : (
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="14" rx="3" />
            <path d="M10 9.5v5l4.5-2.5z" />
          </svg>
        )}
      </div>
    );
  }
  return (
    <div className={`lib-cover n${Math.min(covers.length, 4)}`} aria-hidden="true">
      {covers.map((src) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img referrerPolicy="no-referrer" key={src} src={src} alt="" loading="lazy" />
      ))}
    </div>
  );
}

export function CollectionGrid({ collections }: { collections: CollectionCardData[] }) {
  return (
    <div className="lib-grid">
      {collections.map((c) => {
        const mine = c.role === "my_channels";
        return (
          <Link key={c.id} href={`/library/${c.id}`} className="lib-card">
            <Cover covers={c.covers} avatars={c.avatars} />
            <div className="lib-card-body">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="truncate">{c.name}</h3>
                {mine ? <span className="lib-badge">Yours</span> : null}
              </div>
              <div className="lib-card-meta">
                {c.avatars.length ? (
                  <span className="library-avatars" aria-hidden="true">
                    {c.avatars.slice(0, 4).map((src) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img referrerPolicy="no-referrer" key={src} src={src} alt="" />
                    ))}
                  </span>
                ) : null}
                <span>
                  {c.channelCount === 0
                    ? mine
                      ? "Add your channel"
                      : "No channels yet"
                    : `${c.channelCount} channel${c.channelCount === 1 ? "" : "s"}`}
                </span>
                {c.breakoutsThisWeek > 0 ? (
                  <span className="reading-chip ml-auto">
                    <span className="lib-dot" aria-hidden="true" />
                    {c.breakoutsThisWeek} this week
                  </span>
                ) : null}
              </div>
            </div>
          </Link>
        );
      })}
      <NewCollectionCard />
    </div>
  );
}
