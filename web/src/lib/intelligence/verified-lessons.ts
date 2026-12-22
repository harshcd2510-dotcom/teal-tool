import { MIN_LESSON_EVIDENCE, MIN_VIDEO_IMPRESSIONS } from "./thresholds.ts";

export type BrainFacts = {
  learningVideoN: number;
  reachImpressions: number | null;
  reachImpressionsShort: number | null;
  reachImpressionsRegular: number | null;
  browseCtrMedian: number | null;
  searchCtrMedian: number | null;
  browseCtrMedianShort: number | null;
  searchCtrMedianShort: number | null;
  browseCtrMedianRegular: number | null;
  searchCtrMedianRegular: number | null;
  holdMedian: number | null;
  holdMedianShort: number | null;
  holdMedianRegular: number | null;
  holdNShort: number | null;
  holdNRegular: number | null;
  holdFormatsMixed: boolean;
  kindCounts: Record<string, number>;
};

function asFinite(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asCounts(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const n = asFinite(raw);
    if (n != null) out[key] = n;
  }
  return out;
}

export function readBrainFacts(packaging: Record<string, unknown>, content: Record<string, unknown>): BrainFacts {
  const learningVideoN = Math.max(
    0,
    Math.floor(asFinite(packaging.learningVideoN) ?? asFinite(packaging.videoN) ?? 0),
  );
  const kindCounts = asCounts(packaging.learningKindCounts ?? packaging.kindCounts);
  return {
    learningVideoN,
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
    holdFormatsMixed: content.holdFormatsMixed === true || ((kindCounts.short ?? 0) > 0 && (kindCounts.regular ?? 0) > 0),
    kindCounts,
  };
}

function packagingBelief(format: string): string {
  return `This channel has enough ${format} Reach n and thumbnail impressions to cite stored packaging CTR in words. Do not claim a title pattern caused the CTR. Do not treat browse and search as one ranking. Do not rank Shorts and long-form on one ladder.`;
}

function contentBelief(format: string, hold: number, n: number): string {
  return `Median hold on ${format} is ${Math.round(hold)}% (n=${n}). Retention is content. Do not turn this into a predicted lift. Do not compare Shorts and long-form on one ladder.`;
}

function ctrEligible(impressions: number | null, n: number, browse: number | null, search: number | null) {
  return impressions != null && impressions >= MIN_VIDEO_IMPRESSIONS && n >= MIN_LESSON_EVIDENCE && (browse != null || search != null);
}

/** Catalog rollups stored unapplied. Never invents a 20–30s hook rule. Never one mixed hold/CTR ladder. */
export function draftVerifiedLessons(facts: BrainFacts): Array<{
  key: string;
  kind: "packaging" | "content" | "structure";
  belief: string;
}> {
  const out: Array<{ key: string; kind: "packaging" | "content" | "structure"; belief: string }> = [];
  const shortsN = facts.kindCounts.short ?? 0;
  const regularN = facts.kindCounts.regular ?? 0;

  if (facts.holdFormatsMixed) {
    if (ctrEligible(facts.reachImpressionsShort, shortsN, facts.browseCtrMedianShort, facts.searchCtrMedianShort)) {
      out.push({ key: "verified:packaging:short", kind: "packaging", belief: packagingBelief("Shorts") });
    }
    if (ctrEligible(facts.reachImpressionsRegular, regularN, facts.browseCtrMedianRegular, facts.searchCtrMedianRegular)) {
      out.push({ key: "verified:packaging:regular", kind: "packaging", belief: packagingBelief("long-form") });
    }
  } else if (ctrEligible(facts.reachImpressions, facts.learningVideoN, facts.browseCtrMedian, facts.searchCtrMedian)) {
    out.push({ key: "verified:packaging", kind: "packaging", belief: packagingBelief(shortsN > 0 ? "Shorts" : "long-form") });
  }

  const shortHoldN = facts.holdNShort ?? 0;
  const regularHoldN = facts.holdNRegular ?? 0;
  if (facts.holdMedianShort != null && shortHoldN >= MIN_LESSON_EVIDENCE) {
    out.push({
      key: "verified:content:short",
      kind: "content",
      belief: contentBelief("Shorts", facts.holdMedianShort, shortHoldN),
    });
  }
  if (facts.holdMedianRegular != null && regularHoldN >= MIN_LESSON_EVIDENCE) {
    out.push({
      key: "verified:content:regular",
      kind: "content",
      belief: contentBelief("long-form", facts.holdMedianRegular, regularHoldN),
    });
  }
  if (
    !facts.holdFormatsMixed &&
    facts.holdMedian != null &&
    facts.holdMedianShort == null &&
    facts.holdMedianRegular == null &&
    facts.learningVideoN >= MIN_LESSON_EVIDENCE
  ) {
    out.push({
      key: "verified:content",
      kind: "content",
      belief: contentBelief("the learning catalog", facts.holdMedian, facts.learningVideoN),
    });
  }
  return out;
}
