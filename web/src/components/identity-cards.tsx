"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Identity at a glance — Creator, Channel and Style cards.
 * Each card keeps its own colour as an accent on a calm surface, and its
 * editor opens inside the card, so nothing else on the page moves around.
 */

type Tone = "creator" | "channel" | "style";

const HASH_TO_TONE: Record<string, Tone> = {
  "#face": "creator",
  "#creator": "creator",
  "#channel": "channel",
  "#aura": "style",
  "#style": "style",
};

const ICONS: Record<Tone, string> = {
  creator: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  channel: "M4 6h16v12H4zM10 9.5v5l4-2.5z",
  style: "M12 3l2.2 5.3L20 9l-4.4 3.8L17 18.5 12 15.6 7 18.5l1.4-5.7L4 9l5.8-.7z",
};

function Ring({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? done / total : 0;
  const r = 15;
  const c = 2 * Math.PI * r;
  return (
    <span className="idc-ring" aria-label={`${done} of ${total} filled`}>
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r={r} fill="none" stroke="currentColor" strokeOpacity=".16" strokeWidth="4" />
        <circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={`${c * pct} ${c}`}
          transform="rotate(-90 20 20)"
        />
      </svg>
      <b>{done === total ? "✓" : done}</b>
    </span>
  );
}

function Tags({ values }: { values: string[] }) {
  if (values.length === 0) return null;
  return (
    <div className="idc-tags">
      {values.slice(0, 5).map((value) => (
        <span key={value}>{value}</span>
      ))}
    </div>
  );
}

function IdCard({
  tone,
  title,
  line,
  done,
  total,
  open,
  onToggle,
  preview,
  editor,
}: {
  tone: Tone;
  title: string;
  line: string;
  done: number;
  total: number;
  open: boolean;
  onToggle: () => void;
  preview: ReactNode;
  editor: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open]);
  return (
    <article ref={ref} id={tone} className={`idc idc-${tone}${open ? " is-open" : ""}`}>
      <div className="idc-top">
        <span className="idc-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d={ICONS[tone]} />
          </svg>
        </span>
        <div className="idc-head">
          <h3 className="idc-title">{title}</h3>
          <p className="idc-sub">{line}</p>
        </div>
        <Ring done={done} total={total} />
      </div>
      {open ? null : <div className="idc-body">{preview}</div>}
      <button type="button" className="idc-edit" aria-expanded={open} onClick={onToggle}>
        {open ? "Done" : "Edit →"}
      </button>
      {open ? <div className="idc-editor">{editor}</div> : null}
    </article>
  );
}

export function IdentityCards({
  creator,
  channel,
  style,
  editors,
}: {
  creator: { photos: (string | null)[]; photoCount: number; usage: string | null };
  channel: {
    topic: string | null;
    audience: string | null;
    promise: string | null;
    formats: string[];
    done: number;
    total: number;
  };
  style: { vibe: string[]; colors: string | null; done: number; total: number };
  editors: Record<Tone, ReactNode>;
}) {
  const [open, setOpen] = useState<Tone | null>(null);

  useEffect(() => {
    const sync = () => {
      const tone = HASH_TO_TONE[window.location.hash];
      if (tone) setOpen(tone);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const toggle = (tone: Tone) => {
    const next = open === tone ? null : tone;
    setOpen(next);
    try {
      history.replaceState(null, "", next ? `#${next}` : window.location.pathname);
    } catch {
      /* hash is a convenience only */
    }
  };

  const photosLeft = 3 - creator.photoCount;

  return (
    <div className="idc-grid">
      <IdCard
        tone="creator"
        title="Creator card"
        line={
          creator.photoCount === 3
            ? "Ready to put you on thumbnails"
            : creator.photoCount > 0
              ? `${photosLeft} more photo${photosLeft === 1 ? "" : "s"} to go`
              : "Your face, for thumbnails"
        }
        done={creator.photoCount}
        total={3}
        open={open === "creator"}
        onToggle={() => toggle("creator")}
        preview={
          <>
            <div className="idc-faces">
              {[0, 1, 2].map((i) => {
                const url = creator.photos[i];
                return url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={i} src={url} alt="" />
                ) : (
                  <span key={i} className="idc-face-empty" aria-hidden="true">+</span>
                );
              })}
            </div>
            {creator.usage ? <Tags values={[creator.usage]} /> : null}
          </>
        }
        editor={editors.creator}
      />

      <IdCard
        tone="channel"
        title="Channel card"
        line={channel.topic || "What it’s about, and who it’s for"}
        done={channel.done}
        total={channel.total}
        open={open === "channel"}
        onToggle={() => toggle("channel")}
        preview={
          <>
            {channel.audience ? (
              <p className="idc-line">
                <b>For</b> {channel.audience}
              </p>
            ) : null}
            {channel.promise ? (
              <p className="idc-line">
                <b>Promise</b> {channel.promise}
              </p>
            ) : null}
            <Tags values={channel.formats} />
          </>
        }
        editor={editors.channel}
      />

      <IdCard
        tone="style"
        title="Style card"
        line={style.colors || "Your vibe, hooks and look"}
        done={style.done}
        total={style.total}
        open={open === "style"}
        onToggle={() => toggle("style")}
        preview={<Tags values={style.vibe} />}
        editor={editors.style}
      />
    </div>
  );
}
