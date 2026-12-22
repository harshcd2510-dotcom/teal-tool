import { createHash } from "node:crypto";
import { hasRecommendChooseLoop, type InterventionStageRow } from "./learning.ts";

export const TEAL_CHOICE_EVENT_SCHEMA_VERSION = 1;

export const TEAL_CHOICE_EVENT_TYPES = [
  "artifact_generated",
  "option_shown",
  "option_selected",
  "option_rejected",
  "artifact_edited",
  "recommendation_shown",
  "recommendation_accepted",
  "recommendation_rejected",
  "producer_mutation_applied",
  "producer_mutation_undone",
  "reference_attached",
  "package_used",
] as const;

export type TealChoiceEventType = (typeof TEAL_CHOICE_EVENT_TYPES)[number];

export const TEAL_ARTIFACT_KINDS = [
  "package",
  "title",
  "thumb",
  "hook",
  "section",
  "broll",
  "research",
  "edit",
  "kit",
  "script",
  "recommendation",
  "reference",
  "video",
] as const;

export type TealArtifactKind = (typeof TEAL_ARTIFACT_KINDS)[number];

export const INTERVENTION_STAGES = [
  "recommended",
  "chose",
  "changed",
  "published",
  "metrics",
  "lesson",
] as const;

export const TEAL_CHOICE_SURFACES = [
  "produce",
  "ask",
  "home",
  "rescue",
  "tools",
  "publish",
  "workspace",
] as const;

export type TealChoiceSurface = (typeof TEAL_CHOICE_SURFACES)[number];

export type TealChoiceProvenance = {
  surface: TealChoiceSurface;
  actor: "system" | "user" | "ask";
  engine?: "package" | "script" | "thumbnail" | "clip" | "identity";
};

export type TealChoiceTenant = {
  userId: string;
  channelId: string;
};

export type TealChoiceEventDraft = {
  id?: string;
  schemaVersion?: number;
  type: TealChoiceEventType | string;
  occurredAt?: Date;
  videoId?: string | null;
  artifactKind?: TealArtifactKind | string | null;
  artifactId?: string | null;
  optionId?: string | null;
  proposalEventId?: string | null;
  parentEventId?: string | null;
  interventionId?: string | null;
  idempotencyKey: string;
  provenance: TealChoiceProvenance;
  payload?: Record<string, unknown>;
};

export type TealChoiceEventRecord = {
  id: string;
  schemaVersion: number;
  type: TealChoiceEventType;
  occurredAt: Date;
  userId: string;
  channelId: string;
  videoId: string | null;
  artifactKind: string | null;
  artifactId: string | null;
  optionId: string | null;
  proposalEventId: string | null;
  parentEventId: string | null;
  interventionId: string | null;
  idempotencyKey: string;
  provenanceJson: TealChoiceProvenance;
  payloadJson: Record<string, unknown>;
  createdAt: Date;
};

export type PrepareRefuse = {
  ok: false;
  reason: string;
};

export type PrepareOk = {
  ok: true;
  row: Omit<TealChoiceEventRecord, "createdAt">;
  refusedKeys: string[];
};

const YOUTUBE_METRIC_KEYS = new Set([
  "ctr",
  "impressionsctr",
  "impressions",
  "retention",
  "avgviewpercentage",
  "lift",
  "forecast",
  "hold",
  "browsectr",
  "searchctr",
  "audiencewatchratio",
  "relativeretention",
  "estimatedminutes",
  "subsgained",
  "viewcount",
  "ctrdelta",
  "holddelta",
  "evidence",
]);

const SECRET_KEYS = new Set([
  "apikey",
  "api_key",
  "token",
  "accesstoken",
  "access_token",
  "secret",
  "authorization",
  "password",
  "refreshtoken",
  "refresh_token",
  "idtoken",
  "id_token",
]);

const PROMPT_KEYS = new Set(["prompt", "conversation", "messages", "fullscript", "talkingpoints"]);

const MAX_PAYLOAD_BYTES = 8192;
const MAX_STRING = 200;

export function isTealChoiceEventType(value: string): value is TealChoiceEventType {
  return (TEAL_CHOICE_EVENT_TYPES as readonly string[]).includes(value);
}

export function isTealArtifactKind(value: string): value is TealArtifactKind {
  return (TEAL_ARTIFACT_KINDS as readonly string[]).includes(value);
}

export function choiceIdempotencyKey(parts: Array<string | number | null | undefined>): string {
  return parts.map((part) => String(part ?? "").trim()).filter(Boolean).join(":");
}

export function tealDigest(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex").slice(0, 24);
}

export function utcDay(at: Date = new Date()): string {
  return at.toISOString().slice(0, 10);
}

export function clipText(value: string, max = MAX_STRING): string {
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}

function stableStringify(value: unknown): string {
  if (value == null) return String(value);
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function youtubeMetricKeysIn(value: unknown, found: string[] = []): string[] {
  if (!value || typeof value !== "object") return found;
  if (Array.isArray(value)) {
    for (const item of value) youtubeMetricKeysIn(item, found);
    return found;
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const normalized = normalizeKey(key);
    if (YOUTUBE_METRIC_KEYS.has(normalized) && !found.includes(key)) found.push(key);
    youtubeMetricKeysIn(item, found);
  }
  return found;
}

export function sanitizeChoicePayload(value: unknown): {
  payload: Record<string, unknown>;
  refusedKeys: string[];
} {
  const refusedKeys: string[] = [];
  const scrubbed = scrub(value, refusedKeys);
  const payload =
    scrubbed && typeof scrubbed === "object" && !Array.isArray(scrubbed)
      ? (scrubbed as Record<string, unknown>)
      : {};
  const encoded = JSON.stringify(payload);
  if (encoded.length > MAX_PAYLOAD_BYTES) {
    refusedKeys.push("$size");
    return { payload: { truncated: true, digest: tealDigest(payload) }, refusedKeys };
  }
  return { payload, refusedKeys };
}

function scrub(value: unknown, refusedKeys: string[]): unknown {
  if (value == null) return value;
  if (typeof value === "string") return clipText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map((item) => scrub(item, refusedKeys)).filter((item) => item !== undefined);
  if (typeof value !== "object") return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const normalized = normalizeKey(key);
    if (YOUTUBE_METRIC_KEYS.has(normalized) || SECRET_KEYS.has(normalized) || PROMPT_KEYS.has(normalized)) {
      if (!refusedKeys.includes(key)) refusedKeys.push(key);
      continue;
    }
    const next = scrub(item, refusedKeys);
    if (next !== undefined) out[key] = next;
  }
  return out;
}

export function prepareTealChoiceEvent(
  draft: TealChoiceEventDraft,
  tenant: Partial<TealChoiceTenant> | null | undefined,
): PrepareOk | PrepareRefuse {
  if (!tenant?.userId || !tenant.channelId) {
    return { ok: false, reason: "tenant required" };
  }
  const version = draft.schemaVersion ?? TEAL_CHOICE_EVENT_SCHEMA_VERSION;
  if (version !== TEAL_CHOICE_EVENT_SCHEMA_VERSION) {
    return { ok: false, reason: "unsupported schemaVersion" };
  }
  if (!isTealChoiceEventType(draft.type)) {
    return { ok: false, reason: "unknown event type" };
  }
  if (!draft.idempotencyKey.trim()) {
    return { ok: false, reason: "idempotencyKey required" };
  }
  if (!TEAL_CHOICE_SURFACES.includes(draft.provenance.surface)) {
    return { ok: false, reason: "unknown provenance surface" };
  }
  if (!["system", "user", "ask"].includes(draft.provenance.actor)) {
    return { ok: false, reason: "unknown provenance actor" };
  }
  if (draft.artifactKind && !isTealArtifactKind(draft.artifactKind)) {
    return { ok: false, reason: "unknown artifactKind" };
  }
  const { payload, refusedKeys } = sanitizeChoicePayload(draft.payload ?? {});
  const metricsLeft = youtubeMetricKeysIn(payload);
  if (metricsLeft.length > 0) {
    return { ok: false, reason: `youtube metrics refused: ${metricsLeft.join(",")}` };
  }

  return {
    ok: true,
    refusedKeys,
    row: {
      id: draft.id ?? crypto.randomUUID(),
      schemaVersion: TEAL_CHOICE_EVENT_SCHEMA_VERSION,
      type: draft.type,
      occurredAt: draft.occurredAt ?? new Date(),
      userId: tenant.userId,
      channelId: tenant.channelId,
      videoId: draft.videoId ?? null,
      artifactKind: draft.artifactKind ?? null,
      artifactId: draft.artifactId ?? null,
      optionId: draft.optionId ?? null,
      proposalEventId: draft.proposalEventId ?? null,
      parentEventId: draft.parentEventId ?? null,
      interventionId: draft.interventionId ?? null,
      idempotencyKey: draft.idempotencyKey.trim(),
      provenanceJson: {
        surface: draft.provenance.surface,
        actor: draft.provenance.actor,
        ...(draft.provenance.engine ? { engine: draft.provenance.engine } : {}),
      },
      payloadJson: payload,
    },
  };
}

export type TealChoiceSink = {
  insert(row: TealChoiceEventRecord): Promise<"inserted" | "duplicate">;
  list(query: { channelId: string; userId?: string; videoId?: string }): Promise<TealChoiceEventRecord[]>;
};

export function createMemoryChoiceSink(): TealChoiceSink & { rows: TealChoiceEventRecord[] } {
  const rows: TealChoiceEventRecord[] = [];
  return {
    rows,
    async insert(row) {
      const duplicate = rows.some(
        (existing) => existing.channelId === row.channelId && existing.idempotencyKey === row.idempotencyKey,
      );
      if (duplicate) return "duplicate";
      rows.push({ ...row, createdAt: row.createdAt ?? new Date() });
      return "inserted";
    },
    async list(query) {
      if (!query.channelId) throw new Error("channelId required");
      return rows.filter((row) => {
        if (row.channelId !== query.channelId) return false;
        if (query.userId && row.userId !== query.userId) return false;
        if (query.videoId && row.videoId !== query.videoId) return false;
        return true;
      });
    },
  };
}

export async function recordTealChoiceEvents(
  drafts: TealChoiceEventDraft[],
  tenant: TealChoiceTenant,
  sink: TealChoiceSink,
): Promise<Array<{ id: string; type: TealChoiceEventType; duplicate: boolean; refusedKeys: string[] }>> {
  const out: Array<{ id: string; type: TealChoiceEventType; duplicate: boolean; refusedKeys: string[] }> = [];
  for (const draft of drafts) {
    const prepared = prepareTealChoiceEvent(draft, tenant);
    if (!prepared.ok) continue;
    const row: TealChoiceEventRecord = { ...prepared.row, createdAt: new Date() };
    const status = await sink.insert(row);
    out.push({
      id: row.id,
      type: row.type,
      duplicate: status === "duplicate",
      refusedKeys: prepared.refusedKeys,
    });
  }
  return out;
}

export function listTealChoiceEventsForChannel(
  sink: TealChoiceSink,
  channelId: string,
  options?: { userId?: string; videoId?: string },
) {
  if (!channelId) throw new Error("channelId required");
  return sink.list({ channelId, userId: options?.userId, videoId: options?.videoId });
}

export function walkLineage(
  events: TealChoiceEventRecord[],
  startId: string,
): TealChoiceEventRecord[] {
  const byId = new Map(events.map((event) => [event.id, event]));
  const chain: TealChoiceEventRecord[] = [];
  const seen = new Set<string>();
  let current = byId.get(startId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    const nextId = current.parentEventId ?? current.proposalEventId;
    current = nextId ? byId.get(nextId) : undefined;
  }
  return chain;
}

export function ownedLoopStillUsesInterventionStages(rows: InterventionStageRow[]): boolean {
  return hasRecommendChooseLoop(rows);
}

export function tealEventsAreNotOutcomeStages(): boolean {
  const types: readonly string[] = TEAL_CHOICE_EVENT_TYPES;
  return types.every((type) => type !== "metrics" && type !== "lesson");
}

export type PackageOptionInput = {
  id: string;
  slot: string;
  title: string;
  job: string;
  recommended: boolean;
  chosen: boolean;
};

/** Hook generation must point at the persisted package proposal id, not a freshly minted UUID. */
export function eventForHookGenerated(input: {
  videoId: string;
  hook: { id: string; title: string };
  proposalEventId: string;
}): TealChoiceEventDraft {
  return {
    id: crypto.randomUUID(),
    type: "artifact_generated",
    videoId: input.videoId,
    artifactKind: "hook",
    artifactId: input.hook.id,
    proposalEventId: input.proposalEventId,
    idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "hook", "generated"]),
    provenance: { surface: "produce", actor: "system", engine: "script" },
    payload: { title: clipText(input.hook.title), contentDigest: tealDigest(input.hook.title) },
  };
}

export function eventsForPackageCut(input: {
  videoId: string;
  packages: PackageOptionInput[];
  hook?: { id: string; title: string } | null;
  sourceUrl?: string | null;
  contextAttachments?: Array<{ filename: string; kind: string }>;
}): TealChoiceEventDraft[] {
  const generatedId = crypto.randomUUID();
  const chosen = input.packages.find((item) => item.chosen) ?? input.packages[0] ?? null;
  const shownBySlot = new Map(input.packages.map((item) => [item.slot, crypto.randomUUID()]));
  const selectedId = crypto.randomUUID();
  const events: TealChoiceEventDraft[] = [
    {
      id: generatedId,
      type: "artifact_generated",
      videoId: input.videoId,
      artifactKind: "package",
      artifactId: input.videoId,
      idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "packages", "generated"]),
      provenance: { surface: "produce", actor: "system", engine: "package" },
      payload: {
        slots: input.packages.map((item) => item.slot),
        optionIds: input.packages.map((item) => item.id),
        titles: input.packages.map((item) => clipText(item.title)),
        recommendedSlot: input.packages.find((item) => item.recommended)?.slot ?? null,
      },
    },
  ];

  for (const pkg of input.packages) {
    events.push({
      id: shownBySlot.get(pkg.slot),
      type: "option_shown",
      videoId: input.videoId,
      artifactKind: "package",
      artifactId: pkg.id,
      optionId: pkg.slot,
      proposalEventId: generatedId,
      idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "package", pkg.id, "shown"]),
      provenance: { surface: "produce", actor: "system", engine: "package" },
      payload: {
        slot: pkg.slot,
        title: clipText(pkg.title),
        job: pkg.job,
        recommended: pkg.recommended,
      },
    });
  }

  if (chosen) {
    events.push({
      id: selectedId,
      type: "option_selected",
      videoId: input.videoId,
      artifactKind: "package",
      artifactId: chosen.id,
      optionId: chosen.slot,
      proposalEventId: shownBySlot.get(chosen.slot) ?? generatedId,
      parentEventId: generatedId,
      // Own key: Produce's default must not dedupe away the creator later picking this same package.
      idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "package", chosen.id, "selected", "system"]),
      provenance: { surface: "produce", actor: "system", engine: "package" },
      payload: {
        slot: chosen.slot,
        title: clipText(chosen.title),
        job: chosen.job,
        actor: "system",
      },
    });
  }

  if (input.hook) {
    events.push(
      eventForHookGenerated({
        videoId: input.videoId,
        hook: input.hook,
        proposalEventId: generatedId,
      }),
    );
  }

  if (input.sourceUrl?.trim()) {
    events.push({
      type: "reference_attached",
      videoId: input.videoId,
      artifactKind: "reference",
      artifactId: input.videoId,
      idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "reference", "url", tealDigest(input.sourceUrl.trim())]),
      provenance: { surface: "produce", actor: "user" },
      payload: { kind: "url", urlDigest: tealDigest(input.sourceUrl.trim()) },
    });
  }

  for (const attachment of input.contextAttachments ?? []) {
    events.push({
      type: "reference_attached",
      videoId: input.videoId,
      artifactKind: "reference",
      artifactId: input.videoId,
      idempotencyKey: choiceIdempotencyKey([
        "video",
        input.videoId,
        "reference",
        "file",
        tealDigest(`${attachment.kind}:${attachment.filename}`),
      ]),
      provenance: { surface: "produce", actor: "user" },
      payload: { kind: attachment.kind, filename: clipText(attachment.filename, 80) },
    });
  }

  return events;
}

export function eventsForRescuePackages(input: {
  videoId: string;
  packages: PackageOptionInput[];
  youtubeVideoId: string;
}): TealChoiceEventDraft[] {
  const generatedId = crypto.randomUUID();
  const events: TealChoiceEventDraft[] = [
    {
      id: generatedId,
      type: "artifact_generated",
      videoId: input.videoId,
      artifactKind: "package",
      artifactId: input.videoId,
      idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "rescue", "packages", "generated"]),
      provenance: { surface: "rescue", actor: "system", engine: "package" },
      payload: {
        slots: input.packages.map((item) => item.slot),
        optionIds: input.packages.map((item) => item.id),
        titles: input.packages.map((item) => clipText(item.title)),
        youtubeVideoId: input.youtubeVideoId,
      },
    },
  ];
  for (const pkg of input.packages) {
    events.push({
      type: "option_shown",
      videoId: input.videoId,
      artifactKind: "package",
      artifactId: pkg.id,
      optionId: pkg.slot,
      proposalEventId: generatedId,
      idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "package", pkg.id, "shown"]),
      provenance: { surface: "rescue", actor: "system", engine: "package" },
      payload: { slot: pkg.slot, title: clipText(pkg.title), job: pkg.job, recommended: pkg.recommended },
    });
  }
  return events;
}

export function eventForPackageChoice(input: {
  videoId: string;
  pkg: PackageOptionInput;
  proposalEventId?: string | null;
}): TealChoiceEventDraft {
  return {
    type: "option_selected",
    videoId: input.videoId,
    artifactKind: "package",
    artifactId: input.pkg.id,
    optionId: input.pkg.slot,
    proposalEventId: input.proposalEventId ?? null,
    idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "package", input.pkg.id, "selected"]),
    provenance: { surface: "workspace", actor: "user" },
    payload: { slot: input.pkg.slot, title: clipText(input.pkg.title), job: input.pkg.job, actor: "user" },
  };
}

export function eventsForAskMutation(input: {
  videoId: string;
  block: TealArtifactKind;
  artifactId?: string | null;
  optionId?: string | null;
  proposalEventId?: string | null;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  prompt?: string;
}): TealChoiceEventDraft[] {
  const mutationId = crypto.randomUUID();
  const digest = tealDigest({ before: input.before ?? {}, after: input.after ?? {}, block: input.block });
  const promptDigest = input.prompt ? tealDigest(input.prompt) : null;
  const payload = {
    block: input.block,
    before: input.before ?? {},
    after: input.after ?? {},
    contentDigest: digest,
    ...(promptDigest ? { promptDigest, promptChars: input.prompt!.length } : {}),
  };
  return [
    {
      id: mutationId,
      type: "producer_mutation_applied",
      videoId: input.videoId,
      artifactKind: input.block,
      artifactId: input.artifactId ?? input.videoId,
      optionId: input.optionId ?? null,
      proposalEventId: input.proposalEventId ?? null,
      idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "ask", input.block, digest]),
      provenance: { surface: "ask", actor: "ask" },
      payload,
    },
    {
      type: "artifact_edited",
      videoId: input.videoId,
      artifactKind: input.block,
      artifactId: input.artifactId ?? input.videoId,
      optionId: input.optionId ?? null,
      proposalEventId: input.proposalEventId ?? null,
      parentEventId: mutationId,
      idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "ask", input.block, "edited", digest]),
      provenance: { surface: "ask", actor: "ask" },
      payload,
    },
  ];
}

export function eventForAskUndo(input: {
  videoId: string;
  block: TealArtifactKind;
  parentEventId: string;
  undoneInterventionId?: string | null;
}): TealChoiceEventDraft {
  return {
    type: "producer_mutation_undone",
    videoId: input.videoId,
    artifactKind: input.block,
    artifactId: input.videoId,
    parentEventId: input.parentEventId,
    interventionId: input.undoneInterventionId ?? null,
    idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "ask", "undo", input.parentEventId]),
    provenance: { surface: "ask", actor: "ask" },
    payload: { undoneEventId: input.parentEventId, undoneInterventionId: input.undoneInterventionId ?? null },
  };
}

export function eventForManualEdit(input: {
  videoId: string;
  block: TealArtifactKind;
  artifactId: string;
  optionId?: string | null;
  surface?: TealChoiceSurface;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}): TealChoiceEventDraft {
  const digest = tealDigest({ before: input.before ?? {}, after: input.after ?? {}, artifactId: input.artifactId });
  return {
    type: "artifact_edited",
    videoId: input.videoId,
    artifactKind: input.block,
    artifactId: input.artifactId,
    optionId: input.optionId ?? null,
    idempotencyKey: choiceIdempotencyKey(["video", input.videoId, input.block, input.artifactId, "edited", digest]),
    provenance: { surface: input.surface ?? "workspace", actor: "user" },
    payload: { before: input.before ?? {}, after: input.after ?? {}, contentDigest: digest },
  };
}

export type RecommendationShownInput = {
  kind: string;
  title: string;
  claimIds: string[];
  youtubeVideoId?: string;
};

export function eventsForRecommendationsShown(input: {
  recs: RecommendationShownInput[];
  day?: string;
}): TealChoiceEventDraft[] {
  const day = input.day ?? utcDay();
  return input.recs.map((rec) => {
    const identity = rec.youtubeVideoId ?? (rec.claimIds.join(",") || rec.kind);
    return {
      type: "recommendation_shown" as const,
      artifactKind: "recommendation" as const,
      artifactId: identity,
      optionId: rec.kind,
      idempotencyKey: choiceIdempotencyKey(["rec_shown", day, rec.kind, identity]),
      provenance: { surface: "home" as const, actor: "system" as const },
      payload: {
        kind: rec.kind,
        title: clipText(rec.title),
        claimIds: rec.claimIds,
        ...(rec.youtubeVideoId ? { youtubeVideoId: rec.youtubeVideoId } : {}),
      },
    };
  });
}

export function eventForRecommendationAccepted(input: {
  kind: string;
  identity: string;
  videoId?: string | null;
  youtubeVideoId?: string;
  claimIds?: string[];
}): TealChoiceEventDraft {
  return {
    type: "recommendation_accepted",
    videoId: input.videoId ?? null,
    artifactKind: "recommendation",
    artifactId: input.identity,
    optionId: input.kind,
    idempotencyKey: choiceIdempotencyKey(["rec_accepted", input.kind, input.identity, input.videoId ?? ""]),
    provenance: { surface: "home", actor: "user" },
    payload: {
      kind: input.kind,
      ...(input.youtubeVideoId ? { youtubeVideoId: input.youtubeVideoId } : {}),
      ...(input.claimIds ? { claimIds: input.claimIds } : {}),
    },
  };
}

export function eventForPackageUsed(input: {
  videoId: string;
  packageId?: string | null;
  youtubeVideoId: string;
}): TealChoiceEventDraft {
  return {
    type: "package_used",
    videoId: input.videoId,
    artifactKind: "package",
    artifactId: input.packageId ?? input.videoId,
    idempotencyKey: choiceIdempotencyKey(["video", input.videoId, "package_used", input.youtubeVideoId]),
    provenance: { surface: "publish", actor: "user" },
    payload: { youtubeVideoId: input.youtubeVideoId },
  };
}

export function latestEventId(
  events: TealChoiceEventRecord[],
  match: { types: TealChoiceEventType[]; videoId?: string; artifactKind?: string; artifactId?: string },
): string | null {
  const matched = events
    .filter((event) => {
      if (!match.types.includes(event.type)) return false;
      if (match.videoId && event.videoId !== match.videoId) return false;
      if (match.artifactKind && event.artifactKind !== match.artifactKind) return false;
      if (match.artifactId && event.artifactId !== match.artifactId) return false;
      return true;
    })
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  return matched.at(-1)?.id ?? null;
}
