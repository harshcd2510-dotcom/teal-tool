import { formatStoredCtr } from "../youtube/ctr.ts";
import { globalCraftClaims } from "./craft-corpus.ts";
import { MIN_LESSON_EVIDENCE, MIN_VIDEO_IMPRESSIONS } from "./thresholds.ts";
import type { TealChoiceEventRecord } from "./teal-choice-events.ts";
import { readChannelChoiceLoop, type OwnedOutcomeJoin } from "./teal-choice-reads.ts";
import type {
  ChannelFactInput,
  IntelligenceBundle,
  IntelligenceClaim,
  LessonInput,
} from "./types.ts";

function asFinite(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function readChannelFacts(
  channelId: string,
  packaging: Record<string, unknown>,
  content: Record<string, unknown>,
): ChannelFactInput {
  return {
    channelId,
    learningVideoN: Math.max(0, Math.floor(asFinite(packaging.learningVideoN) ?? asFinite(packaging.videoN) ?? 0)),
    reachImpressions: asFinite(packaging.reachImpressions),
    reachImpressionsShort: asFinite(packaging.reachImpressionsShort),
    reachImpressionsRegular: asFinite(packaging.reachImpressionsRegular),
    browseCtrMedian: asFinite(packaging.browseCtrMedian),
    searchCtrMedian: asFinite(packaging.searchCtrMedian),
    browseCtrMedianShort: asFinite(packaging.browseCtrMedianShort),
    searchCtrMedianShort: asFinite(packaging.searchCtrMedianShort),
    browseCtrMedianRegular: asFinite(packaging.browseCtrMedianRegular),
    searchCtrMedianRegular: asFinite(packaging.searchCtrMedianRegular),
    holdMedian: asFinite(content.holdMedian),
    holdMedianShort: asFinite(content.holdMedianShort),
    holdMedianRegular: asFinite(content.holdMedianRegular),
    holdNShort: asFinite(content.holdNShort),
    holdNRegular: asFinite(content.holdNRegular),
    holdFormatsMixed: content.holdFormatsMixed === true,
    durationMedianS: asFinite(content.durationMedianS),
    kindCounts:
      (packaging.learningKindCounts && typeof packaging.learningKindCounts === "object" && !Array.isArray(packaging.learningKindCounts)
        ? (packaging.learningKindCounts as Record<string, number>)
        : packaging.kindCounts && typeof packaging.kindCounts === "object" && !Array.isArray(packaging.kindCounts)
          ? (packaging.kindCounts as Record<string, number>)
          : undefined),
  };
}

function formatPct(value: number): string {
  return formatStoredCtr(value) ?? `${Math.round(value * 10) / 10}%`;
}

function channelObservations(facts: ChannelFactInput): IntelligenceClaim[] {
  const out: IntelligenceClaim[] = [];
  const n = facts.learningVideoN;
  const kinds = facts.kindCounts
    ? Object.entries(facts.kindCounts)
        .filter(([, count]) => count > 0)
        .map(([kind, count]) => `${kind}:${count}`)
        .join(", ")
    : "";

  if (n > 0) {
    out.push({
      id: "channel:catalog-n",
      kind: "observation",
      scope: "channel",
      topic: "workflow",
      text: `This channel's learning catalog has ${n} video${n === 1 ? "" : "s"}${kinds ? ` (${kinds})` : ""}. Catalog counts are facts, not advice.`,
      provenance: {
        sourceType: "youtube_catalog",
        channelId: facts.channelId,
      },
      freshness: "channel_live",
      evidence: [`n=${n}`],
    });
  }

  const shortsN = facts.kindCounts?.short ?? 0;
  const regularN = facts.kindCounts?.regular ?? 0;
  if (shortsN > 0 && regularN > 0) {
    out.push({
      id: "channel:format-split",
      kind: "observation",
      scope: "channel",
      topic: "content",
      text: "This catalog contains both Shorts and long-form. Do not rank them on one CTR or hold ladder.",
      provenance: {
        sourceType: "youtube_catalog",
        channelId: facts.channelId,
      },
      freshness: "channel_live",
      evidence: [`short=${shortsN}`, `regular=${regularN}`],
    });
  }

  const mixedFormats =
    facts.holdFormatsMixed === true || (shortsN > 0 && regularN > 0);
  out.push(...formatCtrClaims(facts, mixedFormats));
  out.push(...formatHoldClaims(facts, mixedFormats));

  return out;
}

function ctrParts(browse: number | null | undefined, search: number | null | undefined): string[] {
  return [
    browse != null ? `browse CTR ${formatPct(browse)}` : null,
    search != null ? `search CTR ${formatPct(search)}` : null,
  ].filter((part): part is string => Boolean(part));
}

function pushCtrObservation(
  out: IntelligenceClaim[],
  facts: ChannelFactInput,
  input: {
    id: string;
    label: string;
    impressions: number | null | undefined;
    n: number;
    browse: number | null | undefined;
    search: number | null | undefined;
  },
) {
  const impressions = input.impressions ?? 0;
  const parts = ctrParts(input.browse, input.search);
  const ready = impressions >= MIN_VIDEO_IMPRESSIONS && input.n >= MIN_LESSON_EVIDENCE && parts.length > 0;
  if (ready) {
    out.push({
      id: input.id,
      kind: "observation",
      scope: "channel",
      topic: "packaging",
      text: `Impression-weighted Reach on ${input.label}: ${parts.join(" · ")} (impressions=${impressions}, n=${input.n}). CTR is packaging. Not a forecast. Do not rank Shorts and long-form on one ladder.`,
      provenance: {
        sourceType: "youtube_analytics",
        channelId: facts.channelId,
      },
      freshness: "channel_live",
      evidence: [`impressions=${impressions}`, `n=${input.n}`, `format=${input.label}`],
    });
    return;
  }
  if (parts.length > 0) {
    out.push({
      id: `${input.id}-silent`,
      kind: "unknown",
      scope: "channel",
      topic: "packaging",
      text: `${input.label} Reach CTR is stored but not eligible as a channel observation yet (need ≥${MIN_VIDEO_IMPRESSIONS} impressions and n≥${MIN_LESSON_EVIDENCE}). Do not cite a CTR number. Do not invent lift.`,
      provenance: {
        sourceType: "youtube_analytics",
        channelId: facts.channelId,
      },
      freshness: "unknown",
      evidence: [`impressions=${input.impressions ?? "unknown"}`, `n=${input.n}`, `format=${input.label}`],
    });
  }
}

function formatCtrClaims(facts: ChannelFactInput, mixedFormats: boolean): IntelligenceClaim[] {
  const out: IntelligenceClaim[] = [];
  const shortsN = facts.kindCounts?.short ?? 0;
  const regularN = facts.kindCounts?.regular ?? 0;
  const hasSplit =
    facts.browseCtrMedianShort != null ||
    facts.searchCtrMedianShort != null ||
    facts.browseCtrMedianRegular != null ||
    facts.searchCtrMedianRegular != null;
  if (mixedFormats) {
    if (hasSplit) {
      pushCtrObservation(out, facts, {
        id: "channel:ctr-median:short",
        label: "Shorts",
        impressions: facts.reachImpressionsShort,
        n: shortsN,
        browse: facts.browseCtrMedianShort,
        search: facts.searchCtrMedianShort,
      });
      pushCtrObservation(out, facts, {
        id: "channel:ctr-median:regular",
        label: "long-form",
        impressions: facts.reachImpressionsRegular,
        n: regularN,
        browse: facts.browseCtrMedianRegular,
        search: facts.searchCtrMedianRegular,
      });
    } else if (facts.browseCtrMedian != null || facts.searchCtrMedian != null) {
      out.push({
        id: "channel:ctr-mixed",
        kind: "unknown",
        scope: "channel",
        topic: "packaging",
        text: "Reach CTR is stored across Shorts and long-form together. Do not cite one CTR for both formats. Do not invent lift.",
        provenance: {
          sourceType: "youtube_analytics",
          channelId: facts.channelId,
        },
        freshness: "unknown",
        evidence: [`impressions=${facts.reachImpressions ?? "unknown"}`, `n=${facts.learningVideoN}`],
      });
    }
    return out;
  }
  pushCtrObservation(out, facts, {
    id: "channel:ctr-median",
    label: shortsN > 0 ? "Shorts" : "long-form",
    impressions: facts.reachImpressions,
    n: facts.learningVideoN,
    browse: facts.browseCtrMedian ?? (shortsN > 0 ? facts.browseCtrMedianShort : facts.browseCtrMedianRegular),
    search: facts.searchCtrMedian ?? (shortsN > 0 ? facts.searchCtrMedianShort : facts.searchCtrMedianRegular),
  });
  return out;
}

function pushHoldObservation(
  out: IntelligenceClaim[],
  facts: ChannelFactInput,
  input: { id: string; label: string; hold: number | null | undefined; n: number },
) {
  if (input.hold == null) return;
  if (input.n >= MIN_LESSON_EVIDENCE) {
    out.push({
      id: input.id,
      kind: "observation",
      scope: "channel",
      topic: "content",
      text: `Median hold on ${input.label} is ${Math.round(input.hold)}% (n=${input.n}). Retention is content. Not a predicted lift. Do not compare Shorts and long-form on one ladder.`,
      provenance: {
        sourceType: "youtube_analytics",
        channelId: facts.channelId,
      },
      freshness: "channel_live",
      evidence: [`n=${input.n}`, `format=${input.label}`],
    });
    return;
  }
  out.push({
    id: `${input.id}-silent`,
    kind: "unknown",
    scope: "channel",
    topic: "content",
    text: `${input.label} hold is stored but n=${input.n} is below ${MIN_LESSON_EVIDENCE}. Do not treat the median as a verified channel pattern.`,
    provenance: {
      sourceType: "youtube_analytics",
      channelId: facts.channelId,
    },
    freshness: "unknown",
    evidence: [`n=${input.n}`, `format=${input.label}`],
  });
}

function formatHoldClaims(facts: ChannelFactInput, mixedFormats: boolean): IntelligenceClaim[] {
  const out: IntelligenceClaim[] = [];
  const shortN = facts.holdNShort ?? 0;
  const regularN = facts.holdNRegular ?? 0;
  if (mixedFormats || facts.holdMedianShort != null || facts.holdMedianRegular != null) {
    pushHoldObservation(out, facts, {
      id: "channel:hold-median:short",
      label: "Shorts",
      hold: facts.holdMedianShort,
      n: shortN,
    });
    pushHoldObservation(out, facts, {
      id: "channel:hold-median:regular",
      label: "long-form",
      hold: facts.holdMedianRegular,
      n: regularN,
    });
    return out;
  }
  pushHoldObservation(out, facts, {
    id: "channel:hold-median",
    label: "the learning catalog",
    hold: facts.holdMedian,
    n: facts.learningVideoN,
  });
  return out;
}

function lessonClaims(lessons: LessonInput[], channelId: string): IntelligenceClaim[] {
  return lessons
    .filter(
      (row) =>
        row.applied === true &&
        row.confidence !== "low" &&
        row.evidenceN >= MIN_LESSON_EVIDENCE &&
        !/20\s*[–—-]\s*30/.test(row.belief),
    )
    .map((row) => ({
      id: `lesson:${row.id}`,
      kind: "observation" as const,
      scope: "channel" as const,
      topic: row.kind,
      text: row.belief,
      provenance: {
        sourceType: "teal_lesson" as const,
        sourceId: row.id,
        channelId,
      },
      freshness: "channel_live" as const,
      evidence: [`n=${row.evidenceN}`, `confidence=${row.confidence}`],
    }));
}

export function assembleIntelligence(input: {
  channelId?: string | null;
  memoryOn: boolean;
  facts?: ChannelFactInput | null;
  lessons?: LessonInput[];
  includeHistorical?: boolean;
  /** Identity-owned voice. Not Channel Memory; not gated by memoryOn. */
  identityVoice?: IntelligenceClaim[];
  /** This Video’s caption Context. Explicit project context, not Channel Brain. */
  videoVoice?: IntelligenceClaim[];
  /** Pre-built per-channel choice-loop priors. Still gated by memoryOn. */
  choiceLoop?: IntelligenceClaim[];
  /** Raw TEAL-native events; assembler reads them only when Memory is ON. */
  choiceEvents?: TealChoiceEventRecord[];
  /** Owned outcome flags (video id / applied / recommend→choose). Never CTR. */
  choiceOutcomes?: OwnedOutcomeJoin[];
}): IntelligenceBundle {
  const craft = globalCraftClaims({ includeHistorical: input.includeHistorical });
  const channelId = input.channelId ?? input.facts?.channelId ?? null;
  const channelClaims =
    input.memoryOn && channelId && input.facts ? channelObservations(input.facts) : [];
  const lessons =
    input.memoryOn && channelId ? lessonClaims(input.lessons ?? [], channelId) : [];
  const choiceLoopSeen = new Set<string>();
  const choiceLoop =
    input.memoryOn && channelId
      ? [
          ...(input.choiceLoop ?? []).filter(
            (claim) =>
              claim.provenance.sourceType === "teal_choice" &&
              claim.provenance.channelId === channelId &&
              claim.scope === "channel",
          ),
          ...readChannelChoiceLoop({
            channelId,
            memoryOn: true,
            events: (input.choiceEvents ?? []).filter((event) => event.channelId === channelId),
            outcomes: input.choiceOutcomes,
          }),
        ].filter((claim) => {
          if (choiceLoopSeen.has(claim.id)) return false;
          choiceLoopSeen.add(claim.id);
          return true;
        })
      : [];
  const identityVoice = (input.identityVoice ?? []).filter((claim) => claim.scope === "identity");
  const videoVoice = (input.videoVoice ?? []).filter((claim) => claim.scope === "video");
  const claims = [
    ...craft.filter((c) => c.kind !== "unknown"),
    ...channelClaims.filter((c) => c.kind !== "unknown"),
    ...lessons,
    ...choiceLoop,
    ...identityVoice.filter((c) => c.kind !== "unknown"),
    ...videoVoice.filter((c) => c.kind !== "unknown"),
  ];
  const unknowns = [
    ...craft.filter((c) => c.kind === "unknown"),
    ...channelClaims.filter((c) => c.kind === "unknown"),
    ...identityVoice.filter((c) => c.kind === "unknown"),
    ...videoVoice.filter((c) => c.kind === "unknown"),
  ];
  return { channelId, memoryOn: input.memoryOn, claims, unknowns };
}

/** Packaging engines must not see hold/retention lessons — those bait title folklore. */
export type EngineIntelTask =
  | "package"
  | "script"
  | "broll"
  | "thumbnail"
  | "ask_classify"
  | "ask_rewrite"
  | "ask_pack";

export function filterIntelligenceForTask(
  bundle: IntelligenceBundle,
  task: EngineIntelTask,
): IntelligenceBundle {
  if (task !== "package" && task !== "thumbnail") return bundle;
  const keep = (claim: IntelligenceClaim) => claim.topic !== "content";
  return {
    ...bundle,
    claims: bundle.claims.filter(keep),
    unknowns: bundle.unknowns.filter(keep),
  };
}

export function formatIntelligenceForEngine(bundle: IntelligenceBundle): string {
  const lines: string[] = [
    "TEAL intelligence claims (cite provenance in words. Never invent CTR, lift, or a forecast):",
  ];
  for (const claim of [...bundle.claims, ...bundle.unknowns]) {
    const src = claim.provenance.url ?? claim.provenance.sourceType;
    lines.push(
      `- [${claim.kind}/${claim.scope}/${claim.freshness}/${claim.id}] ${claim.text} (source: ${src})`,
    );
  }
  if (!bundle.memoryOn) {
    lines.push("Channel Memory is OFF. Ignore any instinct to cite this creator's catalog stats.");
  }
  if (bundle.claims.some((c) => c.scope === "identity" || c.provenance.sourceType === "creator_transcript")) {
    lines.push("Voice claims are from creator-uploaded .srt/.vtt. Not a YouTube scrape. Not Reach CTR.");
  }
  if (bundle.claims.some((c) => c.scope === "reference")) {
    lines.push(
      "Library claims are attach-only or Ask-retrieved subsets. Memory ON does not dump the Library. Reference ≠ channel.",
    );
  }
  if (bundle.claims.some((c) => c.id.startsWith("public-profile:"))) {
    lines.push(
      "Public channel profile is the creator's own channel read from public uploads (titles, views, dates). YouTube is not connected: no CTR, retention or watch time. Fit ideas to it; never estimate private numbers.",
    );
  }
  if (bundle.claims.some((c) => c.provenance.sourceType === "teal_choice")) {
    lines.push(
      "Choice-loop priors are this channel's TEAL-native interactions. Not Identity. Not YouTube CTR. Silence when n is weak.",
    );
  }
  if (bundle.claims.every((c) => c.scope === "global")) {
    lines.push("No eligible channel-specific observations. Structural YouTube craft only. Silence on this channel's numbers.");
  }
  return lines.join("\n");
}

export function bundleLeaksChannel(bundle: IntelligenceBundle, otherChannelId: string): boolean {
  return [...bundle.claims, ...bundle.unknowns].some(
    (claim) => claim.provenance.channelId != null && claim.provenance.channelId === otherChannelId,
  );
}
