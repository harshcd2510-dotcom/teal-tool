"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Tip } from "@/components/help/tip";
import { STAGE_HELP } from "@/lib/help/copy";
import type { WorkspaceTab } from "@/lib/videos/format";
import type {
  ProduceStage,
  StageRunStatus,
} from "@/lib/videos/produce-progress";

type StageView = {
  status: StageRunStatus;
  caption: string;
  error: string | null;
  /** Built from a template, not Teal's answer: a quiet mark and a Redo, never an error. */
  starter?: boolean;
};

export type ProduceProgressPayload = {
  videoId: string;
  status: string;
  stages: Record<ProduceStage, StageView>;
  libraryCopy: string;
  allReady: boolean;
  failedStage: ProduceStage | null;
  retryStage: ProduceStage | null;
  readyCount: number;
};

const TAB_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  idx: number;
  stage: ProduceStage | null;
}> = [
  { id: "research", label: "Research", idx: 1, stage: "research" },
  { id: "thumbnail", label: "Thumbnail", idx: 2, stage: "thumbnail" },
  { id: "script", label: "Script", idx: 3, stage: "script" },
  { id: "edit", label: "Edit", idx: 4, stage: "edit" },
  { id: "kit", label: "Kit", idx: 5, stage: "kit" },
];

/** Ready stages stay plain; only work in flight or a failure earns a mark. */
function markFor(status: StageRunStatus): "busy" | "failed" | null {
  if (status === "building" || status === "queued") return "busy";
  if (status === "failed") return "failed";
  return null;
}

export function ProduceStageNav({
  videoId,
  tab,
  view,
  initial,
}: {
  videoId: string;
  tab: WorkspaceTab;
  view: "talking" | "script";
  initial: ProduceProgressPayload;
}) {
  const router = useRouter();
  const [payload, setPayload] = useState(initial);
  if (payload.videoId !== initial.videoId) {
    setPayload(initial);
  }
  const lastReady = useRef(initial.readyCount);
  const lastFailed = useRef(initial.failedStage);

  const currentStage = TAB_ITEMS.find((item) => item.id === tab)?.stage ?? null;
  const redoAllowed = payload.status !== "published" && payload.status !== "learning";

  const hrefFor = (nextTab: WorkspaceTab) => {
    const params = new URLSearchParams({ tab: nextTab });
    if (nextTab === "script") params.set("view", view);
    return `/videos/${videoId}?${params.toString()}`;
  };

  useEffect(() => {
    let cancelled = false;
    let interval = 0;
    const tick = async () => {
      try {
        const response = await fetch(`/api/videos/${videoId}/progress`, {
          cache: "no-store",
        });
        if (!response.ok || cancelled) return;
        const next = (await response.json()) as ProduceProgressPayload;
        if (cancelled) return;
        setPayload(next);
        const advanced =
          next.readyCount !== lastReady.current ||
          next.failedStage !== lastFailed.current ||
          next.allReady;
        lastReady.current = next.readyCount;
        lastFailed.current = next.failedStage;
        if (advanced) router.refresh();
        if (next.allReady && interval) window.clearInterval(interval);
      } catch {
        /* poll again */
      }
    };
    interval = window.setInterval(tick, 800);
    void tick();
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [videoId, router]);

  return (
    <div>
      <nav className="stage-nav" aria-label="Video stages">
        {TAB_ITEMS.map((item) => {
          const stageView = item.stage ? payload.stages[item.stage] : null;
          const status = stageView?.status ?? "ready";
          return (
            <Tip key={item.id} side="bottom" text={STAGE_HELP[item.stage ?? "research"].tip}>
            <Link
              href={hrefFor(item.id)}
              aria-current={item.id === tab ? "step" : undefined}
            >
              {markFor(status) ? (
                <span className={`stage-dot is-${markFor(status)}`} aria-hidden="true" />
              ) : null}
              <span className="flex flex-col">
                <span>{item.label}</span>
                {stageView && status !== "ready" ? (
                  <span className="text-[10px] leading-tight text-[var(--text-muted)]">
                    {stageView.caption}
                  </span>
                ) : stageView?.starter ? (
                  <span className="stage-starter-tag">Starter draft</span>
                ) : null}
              </span>
            </Link>
            </Tip>
          );
        })}
      </nav>
      <div className="flex items-center gap-3 text-xs text-[var(--text-dim)]">
        {currentStage && payload.stages[currentStage]?.starter && !payload.failedStage && redoAllowed ? (
          <RedoStarter videoId={videoId} stage={currentStage} />
        ) : payload.failedStage ? (
          <RetryStage
            videoId={videoId}
            stage={payload.failedStage}
            label="stage"
          />
        ) : (
          !payload.allReady && <span>{payload.libraryCopy}</span>
        )}
      </div>
    </div>
  );
}

export function ProduceStageCanvas({
  videoId,
  stage,
  label,
  status,
  error,
  children,
}: {
  videoId: string;
  stage: ProduceStage;
  label: string;
  status: StageRunStatus;
  error: string | null;
  children: ReactNode;
}) {
  if (status === "ready") return <>{children}</>;

  if (status === "failed") {
    return (
      <div className="rounded-xl border border-[var(--accent-red)]/30 bg-[var(--bg-surface-1)] p-6 space-y-3">
        <p className="text-xs font-bold text-[var(--accent-red)]">
          {label} failed
        </p>
        <p className="text-sm text-[var(--text-primary)]">Failed — Retry</p>
        {error ? (
          <p className="text-xs text-[var(--text-secondary)]">{error}</p>
        ) : null}
        <p className="text-xs text-[var(--text-muted)]">
          Earlier stages stay intact. Retry runs {label} again without wiping
          completed work.
        </p>
        <RetryStage videoId={videoId} stage={stage} label={label} />
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-6 space-y-2">
      <p className="text-xs font-bold text-[var(--accent-teal)] flex items-center gap-2">
        <span className="inline-block h-2 w-2 rounded-full bg-[var(--accent-teal)] animate-pulse" />
        {status === "queued" ? `${label} queued` : `Teal is building ${label}…`}
      </p>
      <p className="text-sm text-[var(--text-secondary)]">
        You can leave this workspace, go Home, or start another video. This
        project keeps generating.
      </p>
      {children}
    </div>
  );
}

/** A starter draft is usable as is; Redo asks Teal for its own version of just this stage. */
function RedoStarter({ videoId, stage }: { videoId: string; stage: ProduceStage }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function redo() {
    setPending(true);
    setFailed(false);
    try {
      const response = await fetch(`/api/videos/${videoId}/progress`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "retry", stage }),
      });
      if (!response.ok && response.status !== 409) throw new Error("redo");
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <p className="starter-note">
      <span className="starter-dot" aria-hidden="true" />
      Starter draft
      <button type="button" className="starter-redo" disabled={pending} onClick={() => void redo()}>
        {pending ? "Redoing…" : "Redo"}
      </button>
      {failed ? <span role="alert">Couldn’t start. Try again.</span> : null}
    </p>
  );
}

function RetryStage({
  videoId,
  stage,
  label,
}: {
  videoId: string;
  stage: ProduceStage;
  label: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function retry() {
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/videos/${videoId}/progress`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "retry", stage }),
      });
      // 409: the stage already moved on (another tab retried it) — just show the fresh state.
      if (!response.ok && response.status !== 409) throw new Error("retry");
      router.refresh();
    } catch {
      setError(
        "Couldn’t restart this stage. Try again when your connection is restored.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="btn-primary"
        disabled={pending}
        onClick={() => void retry()}
      >
        {pending ? "Restarting…" : `Retry ${label}`}
      </button>
      {error && (
        <p role="alert" className="text-sm text-[var(--accent-red)]">
          {error}
        </p>
      )}
    </div>
  );
}
