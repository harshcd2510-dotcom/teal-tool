import type { RelatedVideoCard, ResearchOrigin, ResearchPack, UsefulMaterialItem } from "../videos/production-package.ts";
import { oneLine, type ResearchSourceRow, type TopicResearch } from "./topic-report.ts";

/**
 * Research tool → a Video: the research becomes the Video's Research stage,
 * so Thumbnail, Script, Edit and Kit are all written from it. Produce keeps a seeded pack instead
 * of searching again. The same pack, as a digest, is what the Script / Thumbnails / B-roll /
 * Metadata tools read when research is attached.
 */

const MAX_MATERIAL = 20;
const MAX_SUMMARY = 6;

function firstSentence(text: string): string {
  return text.split(/(?<=[.!?])\s+/)[0]?.trim() ?? "";
}

function sourceOf(report: TopicResearch, n: number | null): { source: string; url?: string } {
  const row: ResearchSourceRow | undefined = n == null ? undefined : report.sources.find((source) => source.n === n);
  if (!row) return { source: "Teal’s background knowledge" };
  return { source: row.kind === "notes" ? "Your notes" : row.title, ...(row.url ? { url: row.url } : {}) };
}

/** Web links of the research (for a Kit "Sources" block). */
export function researchSourceUrls(report: TopicResearch, max = 8): string[] {
  return report.sources
    .filter((row) => row.kind === "web" && row.url)
    .map((row) => row.url!)
    .slice(0, max);
}

/**
 * The Video's Research stage from a Research tool run. With `angleIndex`, the video is that angle
 * ("Make this"); otherwise it is the brief Teal proposed for the research.
 */
export function researchPackFromTopicResearch(
  report: TopicResearch,
  input: { format: string; length: string; angleIndex?: number | null; origin?: ResearchOrigin },
): ResearchPack {
  const angle = input.angleIndex != null ? report.angles[input.angleIndex] : undefined;
  const brief = report.brief ?? null;
  const promise = oneLine(
    angle
      ? angle.promise || angle.title
      : brief?.promise || report.angles[0]?.promise || firstSentence(report.overview) || report.topic,
  );
  const angleLine = angle ? angle.pitch : brief?.angle ?? "";

  const material: UsefulMaterialItem[] = [
    ...report.hooks.map((row) => ({ type: "Fact" as const, content: row.text, ...sourceOf(report, row.cite) })),
    ...report.facts.map((row) => ({ type: row.stat ? ("Stat" as const) : ("Fact" as const), content: row.text, ...sourceOf(report, row.cite) })),
    ...report.quotes.map((row) => ({ type: "Quote" as const, content: `“${row.text}” — ${row.who}`, ...sourceOf(report, row.cite) })),
    ...report.stories.map((row) => ({ type: "Story" as const, content: `${row.title}: ${row.text.replace(/\n\n/g, " ")}`, ...sourceOf(report, row.cite) })),
    ...report.myths.map((row) => ({ type: "Counterpoint" as const, content: `Myth: ${row.myth} Truth: ${row.truth}`, ...sourceOf(report, row.cite) })),
    ...report.latest.map((row) => ({ type: "Fact" as const, content: `${row.when}: ${row.what}`, ...sourceOf(report, row.cite) })),
    ...report.timeline.map((row) => ({ type: "Fact" as const, content: `${row.when}: ${row.what}`, ...sourceOf(report, row.cite) })),
  ].slice(0, MAX_MATERIAL);

  const summary = [
    report.overview,
    ...report.sections.map((section) => `${section.heading}. ${section.body.replace(/\n\n/g, " ")}`),
  ]
    .filter(Boolean)
    .slice(0, MAX_SUMMARY)
    .map((paragraph) => (paragraph.length > 900 ? `${paragraph.slice(0, 899).replace(/\s+\S*$/, "")}…` : paragraph));

  const relatedVideos: RelatedVideoCard[] = report.videos.map((video) => ({
    title: video.title,
    covers: video.covers || video.channel || "",
    opportunity: video.gap,
    url: video.url,
    thumbUrl: video.thumbUrl,
  }));

  return {
    brief: {
      what: oneLine(report.topic),
      audience: angle ? "" : brief?.audience ?? "",
      promise,
      angle: angleLine ? oneLine(angleLine, 180) : "",
      format: input.format,
      length: input.length,
    },
    summary,
    keyPoints: angle ? [] : brief?.points ?? [],
    viewerQuestions: report.questions,
    relatedVideos,
    usefulMaterial: material,
    ideasAndAngles: report.angles.filter((row) => row !== angle).map((row) => `${row.title} — ${row.pitch}`),
    sources: report.sources.filter((row) => row.url).map((row) => ({ label: row.title, url: row.url })),
    ...(report.checkFirst.length ? { risks: report.checkFirst } : {}),
    ...(input.origin ? { origin: input.origin } : {}),
  };
}

/** A Research stage that came from the Research tool, or null. */
export function seededResearch(value: unknown): ResearchPack | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const pack = value as ResearchPack;
  return pack.origin?.tool === "research" && pack.brief && Array.isArray(pack.usefulMaterial) ? pack : null;
}

/**
 * Produce's Research stage for a seeded Video: the research as written, plus what Produce adds
 * (the creator's own and Library videos, their link) and this Video's format and length.
 */
export function mergeSeededResearch(seed: ResearchPack, base: ResearchPack): ResearchPack {
  const seenVideos = new Set(seed.relatedVideos.map((card) => card.url ?? card.title));
  const seenSources = new Set(seed.sources.map((row) => row.url ?? row.label));
  return {
    ...seed,
    brief: { ...seed.brief, format: base.brief.format, length: base.brief.length },
    relatedVideos: [...seed.relatedVideos, ...base.relatedVideos.filter((card) => !seenVideos.has(card.url ?? card.title))],
    sources: [...seed.sources, ...base.sources.filter((row) => !seenSources.has(row.url ?? row.label))],
  };
}
