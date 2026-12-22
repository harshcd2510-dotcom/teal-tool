export const PRODUCE_STAGES = ["research", "thumbnail", "script", "edit", "kit"] as const;

export type ProduceStage = (typeof PRODUCE_STAGES)[number];

import type { StageQuality } from "../llm/quality-log.ts";

export type StageRunStatus = "idle" | "queued" | "building" | "ready" | "failed";

export type StageRecord = {
  status: StageRunStatus;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  attempt: number;
  /** Set when the stage turns ready: Teal's work or a template, and what the quality pass fixed. */
  quality?: StageQuality;
};

export type ProduceProgress = {
  version: 1;
  runId: string;
  stages: Record<ProduceStage, StageRecord>;
};

export const STAGE_LABELS: Record<ProduceStage, string> = {
  research: "Research",
  thumbnail: "Thumbnail",
  script: "Script",
  edit: "Edit",
  kit: "Kit",
};

export const STAGE_DEPENDENCY: Record<ProduceStage, ProduceStage | null> = {
  research: null,
  thumbnail: "research",
  script: "thumbnail",
  edit: "script",
  kit: "edit",
};

export const STALE_BUILDING_MS = 3 * 60 * 1000;

const STAGE_SET = new Set<string>(PRODUCE_STAGES);

export function isProduceStage(value: string): value is ProduceStage {
  return STAGE_SET.has(value);
}

export function emptyStageRecord(status: StageRunStatus = "idle"): StageRecord {
  return {
    status,
    error: null,
    startedAt: null,
    finishedAt: null,
    attempt: 0,
  };
}

export function queuedProduceProgress(runId = crypto.randomUUID()): ProduceProgress {
  return {
    version: 1,
    runId,
    stages: {
      research: emptyStageRecord("queued"),
      thumbnail: emptyStageRecord("idle"),
      script: emptyStageRecord("idle"),
      edit: emptyStageRecord("idle"),
      kit: emptyStageRecord("idle"),
    },
  };
}

export function allReadyProduceProgress(runId = "legacy"): ProduceProgress {
  const ready = emptyStageRecord("ready");
  ready.finishedAt = new Date(0).toISOString();
  return {
    version: 1,
    runId,
    stages: {
      research: { ...ready },
      thumbnail: { ...ready },
      script: { ...ready },
      edit: { ...ready },
      kit: { ...ready },
    },
  };
}

function parseStageRecord(value: unknown): StageRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const status = row.status;
  if (
    status !== "idle" &&
    status !== "queued" &&
    status !== "building" &&
    status !== "ready" &&
    status !== "failed"
  ) {
    return null;
  }
  return {
    status,
    error: typeof row.error === "string" && row.error.trim() ? row.error : null,
    startedAt: typeof row.startedAt === "string" ? row.startedAt : null,
    finishedAt: typeof row.finishedAt === "string" ? row.finishedAt : null,
    attempt: Number.isFinite(Number(row.attempt)) ? Math.max(0, Math.floor(Number(row.attempt))) : 0,
    ...(parseStageQuality(row.quality) ? { quality: parseStageQuality(row.quality)! } : {}),
  };
}

function parseStageQuality(value: unknown): StageQuality | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.source !== "teal" && row.source !== "template") return null;
  return {
    source: row.source,
    fixes: Number.isFinite(Number(row.fixes)) ? Math.max(0, Math.floor(Number(row.fixes))) : 0,
    notes: Array.isArray(row.notes) ? row.notes.filter((note): note is string => typeof note === "string").slice(0, 6) : [],
  };
}

export function parseProduceProgress(value: unknown): ProduceProgress | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const stagesRaw = row.stages;
  if (!stagesRaw || typeof stagesRaw !== "object" || Array.isArray(stagesRaw)) return null;
  const stages = stagesRaw as Record<string, unknown>;
  const parsed = {} as Record<ProduceStage, StageRecord>;
  for (const stage of PRODUCE_STAGES) {
    const record = parseStageRecord(stages[stage]);
    if (!record) return null;
    parsed[stage] = record;
  }
  return {
    version: 1,
    runId: typeof row.runId === "string" && row.runId.trim() ? row.runId : "unknown",
    stages: parsed,
  };
}

export function hydrateProduceProgress(input: {
  produceProgressJson?: unknown;
  status?: string | null;
  researchJson?: unknown;
  kitJson?: unknown;
}): ProduceProgress {
  const parsed = parseProduceProgress(input.produceProgressJson);
  if (parsed) return parsed;
  const completeLifecycle =
    input.status === "cut_ready" ||
    input.status === "filming" ||
    input.status === "published" ||
    input.status === "learning";
  if (completeLifecycle && (input.researchJson != null || input.kitJson != null)) {
    return allReadyProduceProgress();
  }
  return queuedProduceProgress("unhydrated");
}

export function stageOrdinal(stage: ProduceStage): number {
  return PRODUCE_STAGES.indexOf(stage) + 1;
}

export function readyStageCount(progress: ProduceProgress): number {
  return PRODUCE_STAGES.filter((stage) => progress.stages[stage].status === "ready").length;
}

export function isAllStagesReady(progress: ProduceProgress): boolean {
  return readyStageCount(progress) === PRODUCE_STAGES.length;
}

export function firstStageWhere(
  progress: ProduceProgress,
  predicate: (record: StageRecord, stage: ProduceStage) => boolean,
): ProduceStage | null {
  for (const stage of PRODUCE_STAGES) {
    if (predicate(progress.stages[stage], stage)) return stage;
  }
  return null;
}

export function failedStage(progress: ProduceProgress): ProduceStage | null {
  return firstStageWhere(progress, (record) => record.status === "failed");
}

export function activeProduceStage(progress: ProduceProgress): ProduceStage | null {
  return firstStageWhere(
    progress,
    (record) => record.status === "building" || record.status === "queued",
  );
}

export function isStaleBuilding(record: StageRecord, nowMs = Date.now(), staleMs = STALE_BUILDING_MS): boolean {
  if (record.status !== "building") return false;
  if (!record.startedAt) return true;
  const started = Date.parse(record.startedAt);
  if (!Number.isFinite(started)) return true;
  return nowMs - started >= staleMs;
}

/** True when this worker still owns an in-flight stage claim (attempt fencing). */
export function ownsStageClaim(
  progress: ProduceProgress,
  stage: ProduceStage,
  claimedAttempt: number,
): boolean {
  const record = progress.stages[stage];
  return record.status === "building" && record.attempt === claimedAttempt;
}

export function canClaimStage(
  progress: ProduceProgress,
  stage: ProduceStage,
  nowMs = Date.now(),
  staleMs = STALE_BUILDING_MS,
): { ok: true } | { ok: false; reason: "ready" | "in_flight" | "blocked" } {
  const record = progress.stages[stage];
  if (record.status === "ready") return { ok: false, reason: "ready" };
  const dependency = STAGE_DEPENDENCY[stage];
  if (dependency && progress.stages[dependency].status !== "ready") {
    return { ok: false, reason: "blocked" };
  }
  if (record.status === "building" && !isStaleBuilding(record, nowMs, staleMs)) {
    return { ok: false, reason: "in_flight" };
  }
  return { ok: true };
}

export function applyStageClaim(
  progress: ProduceProgress,
  stage: ProduceStage,
  now = new Date(),
): ProduceProgress {
  const current = progress.stages[stage];
  return {
    ...progress,
    stages: {
      ...progress.stages,
      [stage]: {
        status: "building" as const,
        error: null,
        startedAt: now.toISOString(),
        finishedAt: null,
        attempt: current.attempt + 1,
      },
    },
  };
}

export function applyStageReady(
  progress: ProduceProgress,
  stage: ProduceStage,
  now = new Date(),
  quality: StageQuality | null = null,
): ProduceProgress {
  const current = { ...progress.stages[stage] };
  // The previous attempt's quality never carries over to this one.
  delete current.quality;
  const next: ProduceProgress = {
    ...progress,
    stages: {
      ...progress.stages,
      [stage]: {
        ...current,
        status: "ready",
        error: null,
        finishedAt: now.toISOString(),
        ...(quality ? { quality } : {}),
      },
    },
  };
  const following = PRODUCE_STAGES[PRODUCE_STAGES.indexOf(stage) + 1];
  if (following && next.stages[following].status === "idle") {
    next.stages = {
      ...next.stages,
      [following]: { ...next.stages[following], status: "queued" },
    };
  }
  return next;
}

export function applyStageFailed(
  progress: ProduceProgress,
  stage: ProduceStage,
  error: string,
  now = new Date(),
): ProduceProgress {
  const current = progress.stages[stage];
  return {
    ...progress,
    stages: {
      ...progress.stages,
      [stage]: {
        ...current,
        status: "failed",
        error: error.trim() || "Stage failed",
        finishedAt: now.toISOString(),
      },
    },
  };
}

/** Retry a failed/stale stage. Ready stages stay ready. Downstream unfinished work is queued. */
export function applyStageRetry(progress: ProduceProgress, stage: ProduceStage): ProduceProgress {
  const stages = { ...progress.stages };
  const start = PRODUCE_STAGES.indexOf(stage);
  for (let i = 0; i < PRODUCE_STAGES.length; i += 1) {
    const name = PRODUCE_STAGES[i]!;
    const record = stages[name];
    if (i < start) continue;
    if (record.status === "ready") continue;
    stages[name] = {
      ...record,
      status: i === start ? "queued" : record.status === "idle" ? "idle" : "queued",
      error: i === start ? null : record.error,
      startedAt: i === start ? null : record.startedAt,
      finishedAt: i === start ? null : record.finishedAt,
    };
  }
  if (stages[stage].status !== "queued") {
    // A Redo of a starter draft starts clean: the old template mark doesn't carry over.
    const record = { ...stages[stage] };
    delete record.quality;
    stages[stage] = { ...record, status: "queued", error: null, startedAt: null, finishedAt: null };
  }
  return { ...progress, stages };
}

/** Only a failed or abandoned (stale) stage may be retried; ready and in-flight work is left alone. */
export function isRetryableRecord(record: StageRecord, nowMs = Date.now()): boolean {
  return record.status === "failed" || isStaleBuilding(record, nowMs);
}

/** A ready stage built from a template instead of Teal's answer: shown as a starter draft. */
export function isStarterDraft(record: StageRecord): boolean {
  return record.status === "ready" && record.quality?.source === "template";
}

/**
 * What the creator may re-queue by hand: a stuck stage, or a starter draft (Redo).
 * Kept apart from `isRetryableRecord` so auto-resume never re-runs a starter draft on its own.
 */
export function isRedoableRecord(record: StageRecord, nowMs = Date.now()): boolean {
  return isRetryableRecord(record, nowMs) || isStarterDraft(record);
}

export function retryableStage(progress: ProduceProgress, nowMs = Date.now()): ProduceStage | null {
  return firstStageWhere(progress, (record) => isRetryableRecord(record, nowMs));
}

/** True when a producing video has no active owner and should be re-scheduled. */
export function needsProduceResume(
  progress: ProduceProgress,
  status: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (status !== "producing") return false;
  if (isAllStagesReady(progress)) return false;
  if (failedStage(progress)) return false;
  if (retryableStage(progress, nowMs)) return true;
  const anyBuilding = PRODUCE_STAGES.some((stage) => progress.stages[stage].status === "building");
  if (anyBuilding) return false;
  return activeProduceStage(progress) !== null;
}

export function workspaceStageMark(record: StageRecord): "ready" | "building" | "failed" | "idle" {
  if (record.status === "ready") return "ready";
  if (record.status === "failed") return "failed";
  if (record.status === "building" || record.status === "queued") return "building";
  return "idle";
}

export function workspaceStageCaption(record: StageRecord): string {
  switch (record.status) {
    case "ready":
      return "✓";
    case "building":
      return "● Teal is building…";
    case "queued":
      return "● Queued";
    case "failed":
      return "Failed — Retry";
    default:
      return "○";
  }
}

/**
 * Videos library / Home status. Never a percentage.
 * Teal is researching… | Teal is building Script… 3/5 | Ready | Failed — Retry
 */
export function libraryProduceCopy(progress: ProduceProgress): string {
  const failed = failedStage(progress);
  if (failed) return "Failed — Retry";
  if (isAllStagesReady(progress)) return "Ready";
  const active = activeProduceStage(progress) ?? firstStageWhere(progress, (record) => record.status !== "ready");
  if (!active) return "Ready";
  const ordinal = stageOrdinal(active);
  const label = STAGE_LABELS[active];
  if (active === "research") return "Teal is researching…";
  return `Teal is building ${label}… ${ordinal}/5`;
}

export function copyContainsForbiddenPercent(text: string): boolean {
  return /\d+\s*%/.test(text);
}

export type VideoLifecycleStatus = "producing" | "cut_ready" | "filming" | "published" | "learning";

export function libraryStatusForVideo(input: {
  kind: "next" | "rescue" | "partial_tool";
  status: VideoLifecycleStatus | string;
  produceProgress?: ProduceProgress | null;
}): string {
  if (input.kind === "rescue") {
    if (input.status === "published") return "Published · waiting for results";
    if (input.status === "learning") return "Published · learning";
    return "Packaging ready";
  }
  if (input.status === "filming") return "Filming";
  if (input.status === "published") return "Published · waiting for results";
  if (input.status === "learning") {
    return "Published · learning";
  }
  if (input.status === "producing" || input.produceProgress) {
    const progress = input.produceProgress;
    if (progress && !isAllStagesReady(progress)) return libraryProduceCopy(progress);
  }
  return "Ready";
}

export function producePublicView(progress: ProduceProgress) {
  return {
    stages: Object.fromEntries(
      PRODUCE_STAGES.map((stage) => [
        stage,
        {
          status: progress.stages[stage].status,
          caption: workspaceStageCaption(progress.stages[stage]),
          error: progress.stages[stage].error,
          starter: isStarterDraft(progress.stages[stage]),
        },
      ]),
    ) as Record<ProduceStage, { status: StageRunStatus; caption: string; error: string | null; starter: boolean }>,
    libraryCopy: libraryProduceCopy(progress),
    allReady: isAllStagesReady(progress),
    failedStage: failedStage(progress),
    retryStage: retryableStage(progress),
    readyCount: readyStageCount(progress),
  };
}

/**
 * Produce Ask is stage-gated. Rescue is not a Produce stage: the pack exists
 * as packaging (title / thumbnail / description) and Ask is allowed as soon
 * as that pack is loaded. Only the stored video kind unlocks it — a posted
 * `tab=rescue` on a Produce video must not skip Produce stage gating.
 */
export function stageReadyForAsk(
  progress: ProduceProgress,
  tab: string,
  videoKind?: string | null,
): boolean {
  if (videoKind === "rescue") return true;
  if (tab === "results" || tab === "workspace") return isAllStagesReady(progress);
  if (!isProduceStage(tab)) return isAllStagesReady(progress);
  return progress.stages[tab].status === "ready";
}
