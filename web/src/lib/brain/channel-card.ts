import { formatImpressions, formatStoredCtr } from "../youtube/ctr.ts";

export type ChannelCardFact = { label: string; value: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asCounts(value: unknown): string | null {
  const row = asRecord(value);
  if (!row) return null;
  const parts = Object.entries(row)
    .filter(([, count]) => typeof count === "number")
    .map(([key, count]) => `${key}: ${count}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function silenceOrCtr(value: unknown, mixed?: boolean): string {
  if (mixed) return "Separated by format (see Shorts vs Long-form metrics below)";
  return formatStoredCtr(asNumber(value)) ?? "Silence — n too weak";
}

function holdLabel(value: unknown): string {
  const n = asNumber(value);
  if (n == null) return "Silence — n too weak";
  return `${n.toFixed(1)}% avg view percentage`;
}

export function packagingFacts(data: Record<string, unknown> | null | undefined): ChannelCardFact[] {
  const row = data ?? {};
  const mixed = row.formatsMixed === true;
  const facts: ChannelCardFact[] = [];
  const impressions = asNumber(row.reachImpressions);
  facts.push({
    label: "Reach impressions",
    value: impressions != null ? formatImpressions(impressions) : "Reach pending",
  });
  if (asNumber(row.reachImpressionsShort) != null) {
    facts.push({
      label: "Shorts impressions",
      value: formatImpressions(asNumber(row.reachImpressionsShort)!),
    });
  }
  if (asNumber(row.reachImpressionsRegular) != null) {
    facts.push({
      label: "Long-form impressions",
      value: formatImpressions(asNumber(row.reachImpressionsRegular)!),
    });
  }
  facts.push({
    label: "Browse CTR (combined)",
    value: silenceOrCtr(row.browseCtrMedian, mixed),
  });
  facts.push({
    label: "Search CTR (combined)",
    value: silenceOrCtr(row.searchCtrMedian, mixed),
  });
  facts.push({
    label: "Shorts browse CTR",
    value: formatStoredCtr(asNumber(row.browseCtrMedianShort)) ?? "Silence — n too weak",
  });
  facts.push({
    label: "Long-form browse CTR",
    value: formatStoredCtr(asNumber(row.browseCtrMedianRegular)) ?? "Silence — n too weak",
  });
  const counts = asCounts(row.learningKindCounts) ?? asCounts(row.kindCounts);
  if (counts) facts.push({ label: "Catalog mix", value: counts });
  const vis = asCounts(row.visibilityCounts);
  if (vis) facts.push({ label: "Visibility", value: vis });
  const learning = asString(row.learningVisibility);
  if (learning) facts.push({ label: "Learning set", value: learning });
  const note = asString(row.note);
  if (note) facts.push({ label: "Note", value: note });
  return facts;
}

export function contentFacts(data: Record<string, unknown> | null | undefined): ChannelCardFact[] {
  const row = data ?? {};
  const mixed = row.holdFormatsMixed === true;
  const facts: ChannelCardFact[] = [
    {
      label: "Hold (combined)",
      value: mixed ? "Silence — Shorts and long-form hold are stored separately" : holdLabel(row.holdMedian),
    },
    { label: "Shorts hold", value: holdLabel(row.holdMedianShort) },
    { label: "Long-form hold", value: holdLabel(row.holdMedianRegular) },
  ];
  const duration = asNumber(row.durationMedianS);
  if (duration != null) {
    facts.push({ label: "Duration median", value: `${Math.round(duration)}s` });
  }
  const note = asString(row.note);
  if (note) facts.push({ label: "Note", value: note });
  return facts;
}

export function structureFacts(data: Record<string, unknown> | null | undefined): ChannelCardFact[] {
  const row = data ?? {};
  const facts: ChannelCardFact[] = [
    {
      label: "Caption-aligned sections",
      value: row.captionAligned === true ? "Aligned" : "Not yet — caption ingest is research-first",
    },
  ];
  const note = asString(row.note);
  if (note) facts.push({ label: "Note", value: note });
  return facts;
}

export function creatorFacts(data: Record<string, unknown> | null | undefined): ChannelCardFact[] {
  const row = data ?? {};
  const facts: ChannelCardFact[] = [];
  const titleLen = asNumber(row.titleLengthMedian);
  facts.push({
    label: "Title length median",
    value: titleLen != null ? `${Math.round(titleLen)} characters` : "Silence — n too weak",
  });
  const note = asString(row.note);
  if (note) facts.push({ label: "Note", value: note });
  return facts;
}

export function factsForRollup(
  kind: "packaging" | "content" | "structure" | "creator",
  data: Record<string, unknown> | null | undefined,
): ChannelCardFact[] {
  if (kind === "packaging") return packagingFacts(data);
  if (kind === "content") return contentFacts(data);
  if (kind === "structure") return structureFacts(data);
  return creatorFacts(data);
}
