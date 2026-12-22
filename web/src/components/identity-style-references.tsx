"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { removeThumbnailStyleReferenceAction } from "@/app/identity/actions";
import type { ThumbnailStyleReference } from "@/lib/identity/style-references";

export function ThumbnailStyleReferenceList({ refs }: { refs: ThumbnailStyleReference[] }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-[var(--text-secondary)]">
        Thumbnail Style References you promoted from Library. A whole channel never becomes
        Identity.
      </p>
      {refs.length === 0 ? (
        <p className="status-note">
          No Thumbnail Style References yet. In{" "}
          <Link href="/library" className="text-[var(--accent-teal)]">
            Library
          </Link>
          , open a specific video thumbnail and choose Use as Thumbnail Style Reference.
        </p>
      ) : (
        <ul className="grid gap-3">
          {refs.map((ref) => (
            <ThumbnailStyleReferenceRow key={ref.youtubeId} refItem={ref} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ThumbnailStyleReferenceRow({ refItem }: { refItem: ThumbnailStyleReference }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);

  if (removed) return null;

  function remove() {
    startTransition(async () => {
      const result = await removeThumbnailStyleReferenceAction(refItem.youtubeId);
      if (result.error) {
        setError(result.error);
        return;
      }
      setRemoved(true);
    });
  }

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3">
      <div className="flex min-w-0 flex-1 gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={refItem.thumbUrl}
          alt=""
          className="h-16 w-28 rounded-lg object-cover border border-[var(--border-subtle)]"
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--text-primary)]">{refItem.title}</p>
          <a
            href={refItem.url}
            target="_blank"
            rel="noreferrer"
            className="mt-1 block text-xs text-[var(--accent-teal)]"
          >
            Open on YouTube ↗
          </a>
        </div>
      </div>
      <button
        type="button"
        className="rounded-xl px-3 py-1.5 text-xs font-semibold text-[var(--accent-red)] disabled:opacity-50"
        onClick={remove}
        disabled={pending}
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      {error ? <small className="w-full text-[var(--accent-red)]">{error}</small> : null}
    </li>
  );
}
