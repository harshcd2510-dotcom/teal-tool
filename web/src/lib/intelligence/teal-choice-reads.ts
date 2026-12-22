import { applyLessonToIdentity } from "../identity/lessons-guard.ts";
import { MIN_LESSON_EVIDENCE } from "./thresholds.ts";
import {
  type TealChoiceEventRecord,
  youtubeMetricKeysIn,
} from "./teal-choice-events.ts";
import type { IntelligenceClaim } from "./types.ts";

export class ChoiceLoopTenantError extends Error {
  constructor(message = "Choice-loop reads require one channelId. Mixed-channel input is refused.") {
    super(message);
    this.name = "ChoiceLoopTenantError";
  }
}

/** ID8 — choice-reads never persist into Identity cards. */
export function applyChoiceReadToIdentity(): never {
  return applyLessonToIdentity();
}

export type OwnedOutcomeJoin = {
  videoId: string;
  appliedLesson: boolean;
  recommendChoose: boolean;
};

export type ChannelChoiceLoopInput = {
  channelId: string;
  memoryOn: boolean;
  events: TealChoiceEventRecord[];
  outcomes?: OwnedOutcomeJoin[];
};

const METRIC_CLAIM = /\b(?:CTR|hold|impressions|viewCount|lift)\s*[=:]?\s*[+\d]|\+18%/i;

function payloadSlot(event: TealChoiceEventRecord): string | null {
  const payload = event.payloadJson;
  if (typeof payload.slot === "string" && payload.slot.trim()) return payload.slot.trim();
  if (typeof event.optionId === "string" && event.optionId.trim()) return event.optionId.trim();
  return null;
}

function payloadJob(event: TealChoiceEventRecord): string | null {
  const job = event.payloadJson.job;
  return typeof job === "string" && job.trim() ? job.trim() : null;
}

function payloadKind(event: TealChoiceEventRecord): string | null {
  const kind = event.payloadJson.kind;
  if (typeof kind === "string" && kind.trim()) return kind.trim();
  if (typeof event.optionId === "string" && event.optionId.trim()) return event.optionId.trim();
  return null;
}

function usableEvents(events: TealChoiceEventRecord[], channelId: string): TealChoiceEventRecord[] {
  if (!channelId.trim()) throw new ChoiceLoopTenantError("channelId required");
  if (events.some((event) => event.channelId !== channelId)) {
    throw new ChoiceLoopTenantError();
  }
  return events.filter((event) => youtubeMetricKeysIn(event.payloadJson).length === 0);
}

/** Only a choice the creator made teaches a preference. Produce's automatic default is a system row. */
function isCreatorChoice(event: TealChoiceEventRecord): boolean {
  return event.provenanceJson?.actor === "user";
}

function latestPackageSelectionByVideo(events: TealChoiceEventRecord[]): TealChoiceEventRecord[] {
  const byVideo = new Map<string, TealChoiceEventRecord>();
  const ordered = [...events].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  for (const event of ordered) {
    if (event.type !== "option_selected") continue;
    if (!isCreatorChoice(event)) continue;
    if (event.artifactKind !== "package") continue;
    if (!event.videoId) continue;
    byVideo.set(event.videoId, event);
  }
  return [...byVideo.values()];
}

function leadingCount(counts: Map<string, number>): { key: string; n: number; total: number } | null {
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  if (total < MIN_LESSON_EVIDENCE) return null;
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const lead = ranked[0];
  if (!lead) return null;
  if (ranked[1] && ranked[1][1] === lead[1]) return null;
  return { key: lead[0], n: lead[1], total };
}

export function sanitizeOwnedOutcomeJoin(value: unknown): OwnedOutcomeJoin | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (youtubeMetricKeysIn(row).length > 0) return null;
  if (typeof row.videoId !== "string" || !row.videoId.trim()) return null;
  return {
    videoId: row.videoId.trim(),
    appliedLesson: row.appliedLesson === true,
    recommendChoose: row.recommendChoose === true,
  };
}

function hypothesisClaim(input: {
  id: string;
  channelId: string;
  topic: IntelligenceClaim["topic"];
  text: string;
  evidence: string[];
}): IntelligenceClaim | null {
  if (METRIC_CLAIM.test(input.text)) return null;
  return {
    id: input.id,
    kind: "hypothesis",
    scope: "channel",
    topic: input.topic,
    text: input.text,
    provenance: {
      sourceType: "teal_choice",
      channelId: input.channelId,
    },
    freshness: "channel_live",
    evidence: input.evidence,
  };
}

function titleSlotClaim(events: TealChoiceEventRecord[], channelId: string): IntelligenceClaim | null {
  const selected = latestPackageSelectionByVideo(events);
  const jobs = new Map<string, number>();
  for (const event of selected) {
    const job = payloadJob(event) ?? payloadSlot(event);
    if (!job) continue;
    jobs.set(job, (jobs.get(job) ?? 0) + 1);
  }
  const lead = leadingCount(jobs);
  if (!lead) return null;
  return hypothesisClaim({
    id: "choice:title-slot",
    channelId,
    topic: "packaging",
    text: `This creator selected ${lead.key} titles on ${lead.n} of ${lead.total} package choices on this channel (n=${lead.total}). Hypothesis about craft preference. Not a CTR forecast. Not Identity.`,
    evidence: [`n=${lead.total}`, `lead=${lead.key}:${lead.n}`],
  });
}

function rescueAcceptClaim(events: TealChoiceEventRecord[], channelId: string): IntelligenceClaim | null {
  const shown = events.filter(
    (event) => event.type === "recommendation_shown" && payloadKind(event) === "rescue",
  ).length;
  const accepted = events.filter(
    (event) => event.type === "recommendation_accepted" && payloadKind(event) === "rescue",
  ).length;
  if (accepted < MIN_LESSON_EVIDENCE) return null;
  return hypothesisClaim({
    id: "choice:rescue-accept",
    channelId,
    topic: "packaging",
    text: `This creator accepted Rescue packaging on ${accepted} of ${shown} shown Rescue recs (n=${accepted}). Hypothesis. Not Identity. Ignores are not rejects.`,
    evidence: [`accepted=${accepted}`, `shown=${shown}`],
  });
}

function askUndoClaim(events: TealChoiceEventRecord[], channelId: string): IntelligenceClaim | null {
  const applied = events.filter((event) => event.type === "producer_mutation_applied").length;
  const undone = events.filter((event) => event.type === "producer_mutation_undone").length;
  if (applied < MIN_LESSON_EVIDENCE) return null;
  return hypothesisClaim({
    id: "choice:ask-undo",
    channelId,
    topic: "workflow",
    text: `Ask Teal mutations were undone on ${undone} of ${applied} applies on this channel (n=${applied}). Hypothesis about edit preference. Not Identity.`,
    evidence: [`applied=${applied}`, `undone=${undone}`],
  });
}

function homeRecClaim(events: TealChoiceEventRecord[], channelId: string): IntelligenceClaim | null {
  const shown = events.filter((event) => event.type === "recommendation_shown").length;
  const accepted = events.filter((event) => event.type === "recommendation_accepted").length;
  const rejected = events.filter((event) => event.type === "recommendation_rejected").length;
  if (shown < MIN_LESSON_EVIDENCE) return null;
  return hypothesisClaim({
    id: "choice:home-recs",
    channelId,
    topic: "workflow",
    text: `Home recommendations were shown ${shown} times on this channel; accepted ${accepted}. Ignores are not rejects. Not Identity.`,
    evidence: [`shown=${shown}`, `accepted=${accepted}`, `explicitRejected=${rejected}`],
  });
}

function outcomeJoinClaim(
  events: TealChoiceEventRecord[],
  outcomes: OwnedOutcomeJoin[],
  channelId: string,
): IntelligenceClaim | null {
  const chosenVideoIds = new Set(
    events
      .filter(
        (event) =>
          (event.type === "option_selected" && event.artifactKind === "package" && isCreatorChoice(event)) ||
          event.type === "package_used",
      )
      .map((event) => event.videoId)
      .filter((id): id is string => Boolean(id)),
  );
  const byVideo = new Map<string, OwnedOutcomeJoin>();
  for (const row of outcomes) {
    const clean = sanitizeOwnedOutcomeJoin(row);
    if (!clean) continue;
    byVideo.set(clean.videoId, clean);
  }
  let joined = 0;
  for (const videoId of chosenVideoIds) {
    const outcome = byVideo.get(videoId);
    if (outcome?.appliedLesson) joined += 1;
  }
  if (joined < MIN_LESSON_EVIDENCE) return null;
  return hypothesisClaim({
    id: "choice:outcome-join",
    channelId,
    topic: "workflow",
    text: `${joined} of ${chosenVideoIds.size} chosen packages on this channel later had an owned applied lesson. Outcome numbers stay in Channel Brain lessons, not in choice events. Not Identity.`,
    evidence: [`joined=${joined}`, `chosenVideos=${chosenVideoIds.size}`],
  });
}

export function readChannelChoiceLoop(input: ChannelChoiceLoopInput): IntelligenceClaim[] {
  if (!input.memoryOn) return [];
  const events = usableEvents(input.events, input.channelId);
  const outcomes = (input.outcomes ?? [])
    .map((row) => sanitizeOwnedOutcomeJoin(row))
    .filter((row): row is OwnedOutcomeJoin => row != null);
  return [
    titleSlotClaim(events, input.channelId),
    rescueAcceptClaim(events, input.channelId),
    askUndoClaim(events, input.channelId),
    homeRecClaim(events, input.channelId),
    outcomeJoinClaim(events, outcomes, input.channelId),
  ].filter((claim): claim is IntelligenceClaim => claim != null);
}

export function choiceLoopWritesIdentity(): false {
  return false;
}
