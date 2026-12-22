import { z } from "zod";
import { joinLlmText } from "../engines/llm-text.ts";
import { isYoutubeHost, canonicalWatchUrl, parseYoutubeVideoId } from "../reference-library/parse-youtube.ts";
import type { RetrievedLibraryHit } from "../reference-library/types.ts";
import { tokenizeTopic } from "../videos/related-from-catalog.ts";
import { safeHttpUrl, sourceHost, type WebCitation } from "./web-citations.ts";

/**
 * The Research tool's report: research on a topic before a video, the way big
 * YouTubers research: learn the topic, then look at it as a video. Pure shapes, validation and text
 * output; the engine (`lib/engines/topic-research.ts`) runs the searches and the model calls.
 *
 * Every link comes from a real search result or the creator's own input; the model cites by number.
 * A statistic, a date, a quote or a "surprising fact" without a source we hold is dropped.
 */

export type ResearchSourceKind = "web" | "link" | "notes";

/** A numbered source the model may cite. The snippet goes to the model only, never to the page. */
export type NumberedSource = {
  n: number;
  title: string;
  host: string;
  url?: string;
  snippet?: string;
  kind: ResearchSourceKind;
};

export type ResearchSourceRow = Omit<NumberedSource, "snippet">;

export type VideoOrigin = "web" | "library" | "yours" | "link";

/** An existing YouTube video the model may judge (V1, V2 …). Never a model-written link. */
export type VideoCandidate = {
  ref: string;
  youtubeId: string;
  title: string;
  url: string;
  thumbUrl: string;
  channel: string | null;
  snippet: string;
  from: VideoOrigin;
};

export type ResearchVideo = Omit<VideoCandidate, "ref" | "snippet"> & { covers: string; gap: string };

export type VerdictCall = "make" | "sharpen" | "wait" | "skip";

export type ResearchVerdict = { call: VerdictCall; headline: string; for: string[]; against: string[] };

/** The video Teal would make from this research: what Produce and the tools build on. */
export type VideoBrief = { promise: string; angle: string; audience: string; points: string[] };

export type ResearchAngle = { title: string; pitch: string; promise?: string };

export type TopicResearch = {
  topic: string;
  /** The short version: two or three sentences. */
  overview: string;
  /** The full picture, in the order a viewer should learn it. */
  sections: Array<{ heading: string; body: string; cites: number[] }>;
  terms: Array<{ term: string; meaning: string }>;
  timeline: Array<{ when: string; what: string; cite: number }>;
  facts: Array<{ text: string; stat: boolean; cite: number | null }>;
  stories: Array<{ title: string; text: string; cite: number | null }>;
  people: Array<{ name: string; who: string }>;
  quotes: Array<{ text: string; who: string; cite: number }>;
  latest: Array<{ when: string; what: string; cite: number }>;
  /** Surprising facts a hook can open on. Always sourced. */
  hooks: Array<{ text: string; why: string; cite: number }>;
  myths: Array<{ myth: string; truth: string; cite: number | null }>;
  debates: Array<{ question: string; sides: Array<{ side: string; case: string }>; cite: number | null }>;
  questions: string[];
  visuals: string[];
  checkFirst: string[];
  videos: ResearchVideo[];
  angles: ResearchAngle[];
  /** Absent on runs saved before 2026-10-08's integrations. */
  brief?: VideoBrief | null;
  verdict: ResearchVerdict | null;
  sources: ResearchSourceRow[];
  coverage: { web: boolean; searches: number; model: boolean; asOf: string };
};

const MAX_TEXT_SOURCES = 16;
const MAX_WEB_VIDEOS = 6;
const MAX_LIBRARY_VIDEOS = 8;
const MAX_VIDEOS = 12;

/* ------------------------------------------------------------------------------------------ */
/* Model answer schemas (lenient: one bad row is dropped, not the whole answer)                */

function clipAt(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
}

const clip = (min: number, max: number) =>
  z
    .unknown()
    .transform((value) => clipAt(joinLlmText(value).replace(/[ \t]+/g, " "), max))
    .pipe(z.string().min(min));

/** Optional text: a missing key is "" (Zod 4 rejects a missing key on a piped schema). */
const optText = (max: number) =>
  z
    .unknown()
    .optional()
    .transform((value) => clipAt(joinLlmText(value).replace(/[ \t]+/g, " "), max));

/** Paragraph text: keeps blank lines between paragraphs. */
const prose = (min: number, max: number) =>
  z
    .unknown()
    .transform((value) => {
      const raw = Array.isArray(value) ? value.map((part) => joinLlmText(part)).filter(Boolean).join("\n\n") : joinLlmText(value);
      const paragraphs = raw
        .split(/\n\s*\n/)
        .map((part) => part.replace(/\s+/g, " ").trim())
        .filter(Boolean);
      return clipAt(paragraphs.join("\n\n"), max);
    })
    .pipe(z.string().min(min));

function parseRef(value: unknown): number | null {
  const n = typeof value === "string" ? Number.parseInt(value.replace(/\D/g, ""), 10) : value;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
}

const sourceRef = z.unknown().optional().transform((value) => parseRef(Array.isArray(value) ? value[0] : value));
const sourceRefs = z
  .unknown()
  .optional()
  .transform((value) => (Array.isArray(value) ? value : value == null ? [] : [value]).map(parseRef).filter((n): n is number => n != null));

function rows<T extends z.ZodType>(row: T, count: number) {
  return z
    .unknown()
    .optional()
    .transform((value) => {
      const items = Array.isArray(value) ? value : [];
      const out: Array<z.output<T>> = [];
      for (const item of items) {
        const parsed = row.safeParse(item);
        if (parsed.success) out.push(parsed.data);
        if (out.length >= count) break;
      }
      return out;
    });
}

const list = (min: number, max: number, count: number) =>
  z
    .unknown()
    .optional()
    .transform((value) =>
      (Array.isArray(value) ? value : [])
        .map((row) => clipAt(joinLlmText(row).replace(/\s+/g, " "), max))
        .filter((row) => row.length >= min)
        .slice(0, count),
    );

export const learnResultSchema = z.object({
  overview: z.unknown().optional().transform((value) => clipAt(joinLlmText(value).replace(/\s+/g, " "), 900)),
  sections: rows(z.object({ heading: clip(3, 80), body: prose(40, 3000), sources: sourceRefs }), 6),
  terms: rows(z.object({ term: clip(2, 60), meaning: clip(6, 280) }), 8),
  timeline: rows(z.object({ when: clip(2, 40), what: clip(6, 320), source: sourceRef }), 12),
  facts: rows(
    z.object({ text: clip(8, 420), kind: z.enum(["Fact", "Stat"]).catch("Fact"), source: sourceRef }),
    12,
  ),
  stories: rows(z.object({ title: clip(3, 80), text: prose(20, 1000), source: sourceRef }), 4),
  people: rows(z.object({ name: clip(2, 80), who: clip(4, 240) }), 6),
  quotes: rows(z.object({ text: clip(8, 420), who: clip(2, 120), source: sourceRef }), 5),
  latest: rows(z.object({ when: clip(2, 40), what: clip(8, 420), source: sourceRef }), 6),
}).refine((value) => value.overview.length >= 20 || value.sections.length > 0, {
  message: "research needs an overview or a section",
});

export type LearnResult = z.output<typeof learnResultSchema>;

const briefSchema = z.object({
  promise: clip(4, 140),
  angle: optText(300),
  audience: optText(200),
  points: list(4, 280, 6),
});

const verdictSchema = z.object({
  call: z.enum(["make", "sharpen", "wait", "skip"]),
  headline: clip(8, 220),
  for: list(4, 240, 4),
  against: list(4, 240, 4),
});

export const lensResultSchema = z.object({
  hooks: rows(z.object({ text: clip(8, 420), why: optText(220), source: sourceRef }), 5),
  myths: rows(z.object({ myth: clip(6, 260), truth: clip(8, 520), source: sourceRef }), 5),
  debates: rows(
    z.object({
      question: clip(6, 220),
      sides: rows(z.object({ side: clip(2, 80), case: clip(8, 420) }), 3),
      source: sourceRef,
    }),
    3,
  ),
  questions: list(6, 220, 8),
  visuals: list(6, 260, 6),
  checkFirst: list(8, 320, 5),
  videos: rows(
    z.object({
      ref: z.unknown().transform((value) => joinLlmText(value).toUpperCase().replace(/[^V0-9]/g, "")),
      covers: optText(240),
      gap: optText(240),
    }),
    MAX_VIDEOS,
  ),
  angles: rows(z.object({ title: clip(4, 90), pitch: clip(8, 320), promise: optText(140) }), 5),
  brief: z
    .unknown()
    .optional()
    .transform((value) => {
      const parsed = briefSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    }),
  verdict: z
    .unknown()
    .optional()
    .transform((value) => {
      const parsed = verdictSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    }),
}).refine(
  (value) =>
    value.hooks.length + value.myths.length + value.questions.length + value.angles.length + value.videos.length > 0 ||
    value.verdict != null ||
    value.brief != null,
  { message: "the video lens needs at least one block" },
);

export type LensResult = z.output<typeof lensResultSchema>;

/** A model answer with nothing in it is a failed answer, not an empty report. */
export function learnHasContent(result: LearnResult | null): result is LearnResult {
  return Boolean(result && (result.overview.length >= 20 || result.sections.length > 0));
}

/* ------------------------------------------------------------------------------------------ */
/* Sources and existing videos                                                                 */

function cleanVideoTitle(title: string): string {
  return title.replace(/\s*[-–|]\s*YouTube\s*$/i, "").trim();
}

function youtubeVideoIdFromUrl(raw: string): string | null {
  const url = safeHttpUrl(raw);
  if (!url) return null;
  if (!isYoutubeHost(new URL(url).hostname)) return null;
  return parseYoutubeVideoId(url);
}

export function youtubeThumb(youtubeId: string): string {
  return `https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg`;
}

/** YouTube pages in the search results are existing videos, not text sources. */
export function isYoutubeUrl(raw: string): boolean {
  const url = safeHttpUrl(raw);
  return Boolean(url && isYoutubeHost(new URL(url).hostname));
}

/**
 * Numbered sources the model may cite: the web pages the searches read (YouTube pages excluded,
 * duplicates collapsed), then the creator's link and notes.
 */
export function numberResearchSources(input: {
  citations: WebCitation[];
  sourceUrl?: string | null;
  notes?: string | null;
}): NumberedSource[] {
  const out: NumberedSource[] = [];
  const seen = new Set<string>();
  for (const cite of input.citations) {
    if (out.length >= MAX_TEXT_SOURCES) break;
    const url = safeHttpUrl(cite.url);
    if (!url || seen.has(url) || isYoutubeUrl(url)) continue;
    seen.add(url);
    out.push({ n: out.length + 1, title: cite.title, host: sourceHost(url), url, snippet: cite.snippet, kind: "web" });
  }
  const link = input.sourceUrl ? safeHttpUrl(input.sourceUrl) : null;
  if (link && !seen.has(link) && !isYoutubeUrl(link)) {
    out.push({ n: out.length + 1, title: "Your link", host: sourceHost(link), url: link, kind: "link" });
  }
  const notes = input.notes?.trim();
  if (notes && notes.length >= 30) {
    out.push({ n: out.length + 1, title: "Your notes", host: "you", snippet: notes.slice(0, 3000), kind: "notes" });
  }
  return out;
}

type CandidateSeed = Omit<VideoCandidate, "ref">;

/** YouTube links the web searches returned (and the creator's own YouTube link). */
export function webVideoSeeds(citations: WebCitation[], sourceUrl?: string | null): CandidateSeed[] {
  const out: CandidateSeed[] = [];
  const linkId = sourceUrl ? youtubeVideoIdFromUrl(sourceUrl) : null;
  if (linkId) {
    out.push({ youtubeId: linkId, title: "Your link", url: canonicalWatchUrl(linkId), thumbUrl: youtubeThumb(linkId), channel: null, snippet: "", from: "link" });
  }
  for (const cite of citations) {
    const id = youtubeVideoIdFromUrl(cite.url);
    if (!id) continue;
    out.push({
      youtubeId: id,
      title: cleanVideoTitle(cite.title) || "YouTube video",
      url: canonicalWatchUrl(id),
      thumbUrl: youtubeThumb(id),
      channel: null,
      snippet: cite.snippet.slice(0, 300),
      from: "web",
    });
  }
  return out;
}

/**
 * Library videos from the creator's context pick that share words with the topic. The pick's
 * "newest uploads" fallback is not research, so a video with no word in common is left out.
 */
export function libraryVideoSeeds(input: {
  topic: string;
  hits: RetrievedLibraryHit[];
  ownChannelTitles: string[];
}): CandidateSeed[] {
  const tokens = tokenizeTopic(input.topic);
  if (tokens.length === 0) return [];
  const own = new Set(input.ownChannelTitles.map((title) => title.trim().toLowerCase()).filter(Boolean));
  const out: CandidateSeed[] = [];
  for (const hit of input.hits) {
    if (hit.kind !== "video" && hit.kind !== "discovered_video") continue;
    const id = hit.youtubeId && parseYoutubeVideoId(hit.youtubeId);
    if (!id || !hit.title) continue;
    const title = hit.title.toLowerCase();
    if (!tokens.some((token) => title.includes(token))) continue;
    const mine = hit.channelTitle ? own.has(hit.channelTitle.trim().toLowerCase()) : false;
    out.push({
      youtubeId: id,
      title: hit.title,
      url: canonicalWatchUrl(id),
      thumbUrl: (hit.thumbUrl && safeHttpUrl(hit.thumbUrl)) || youtubeThumb(id),
      channel: hit.channelTitle,
      snippet: "",
      from: mine ? "yours" : "library",
    });
  }
  return out;
}

/** The creator's own videos first, then their Library, then the web; one row per video. */
export function videoCandidates(input: { library: CandidateSeed[]; web: CandidateSeed[] }): VideoCandidate[] {
  const order: Record<VideoOrigin, number> = { link: 0, yours: 1, library: 2, web: 3 };
  const seeds = [...input.library.slice(0, MAX_LIBRARY_VIDEOS), ...input.web.filter((seed) => seed.from === "link"), ...input.web.filter((seed) => seed.from === "web").slice(0, MAX_WEB_VIDEOS)];
  const seen = new Set<string>();
  const out: VideoCandidate[] = [];
  for (const seed of seeds.sort((a, b) => order[a.from] - order[b.from])) {
    if (seen.has(seed.youtubeId)) continue;
    seen.add(seed.youtubeId);
    out.push({ ...seed, ref: `V${out.length + 1}` });
    if (out.length >= MAX_VIDEOS) break;
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ */
/* Prompt payload                                                                              */

export type FacetNotes = { heading: string; notes: string; cites: number[] };

export function topicResearchPayload(input: {
  topic: string;
  notes?: string | null;
  today: string;
  sources: NumberedSource[];
  facets: FacetNotes[];
  videos?: VideoCandidate[];
  youtubeNotes?: string | null;
  channelNote?: string;
}): string {
  const lines = [
    `Topic to research: ${input.topic.trim().slice(0, 3000)}`,
    input.notes?.trim() ? `What the creator wants to find out:\n${input.notes.trim().slice(0, 3000)}` : "",
    `Today: ${input.today}`,
    input.channelNote?.trim() ? `The creator's channel:\n${input.channelNote.trim()}` : "",
    input.facets.length
      ? input.facets.map((facet) => `Web research notes — ${facet.heading}:\n${facet.notes.trim()}`).join("\n\n")
      : "No web search ran: do not state numbers, dates or quotes unless a numbered source below has them.",
    input.sources.length
      ? `Numbered sources:\n${input.sources
          .map((row) => `[${row.n}] ${row.title}${row.kind === "web" ? ` (${row.host})` : ""}${row.snippet ? `\n${row.snippet}` : ""}`)
          .join("\n\n")}`
      : "Numbered sources: none.",
    input.videos
      ? input.videos.length
        ? `Existing YouTube videos (judge by title and snippet; you have not watched them):\n${input.videos
            .map((video) => {
              const who = video.from === "yours" ? "the creator's own channel" : video.channel ?? (video.from === "link" ? "linked by the creator" : "found on the web");
              return `[${video.ref}] ${video.title} — ${who}${video.snippet ? `\n${video.snippet}` : ""}`;
            })
            .join("\n")}`
        : "Existing YouTube videos: none found (no YouTube search ran). Say what you could not see."
      : "",
    input.youtubeNotes?.trim() ? `What the YouTube search found:\n${input.youtubeNotes.trim()}` : "",
  ];
  return lines.filter(Boolean).join("\n\n");
}

/* ------------------------------------------------------------------------------------------ */
/* Merge: model answers + what we actually hold → the report                                  */

/** Percentages, money and large quantities are statistics: they need a source. Years are not. */
const STAT_LIKE =
  /\d+(?:[.,]\d+)?\s?(?:%|percent\b|per cent\b)|[$₹€£]\s?\d|\b\d[\d,.]*\s?(?:million|billion|trillion|thousand|crore|lakh|bn|mn)\b/i;
/** Same bar as Produce Research for a fact row: two or more digits, or a percentage. */
const NUMBERISH = /\d{2,}|\d+(?:\.\d+)?\s?%/;
const FORECAST = /\b(?:ctr|click[- ]through)\b|\bviews?\s+(?:will|would)\b|\bgo(?:es)? viral\b|\+\d+(?:\.\d+)?\s?%|\bguarantee/i;

export function looksLikeStat(text: string): boolean {
  return STAT_LIKE.test(text);
}

/** Uncited prose keeps its explanation and loses the sentences that carry a statistic. */
export function dropUncitedStats(text: string): string {
  return text
    .split(/\n\n/)
    .map((paragraph) =>
      paragraph
        .split(/(?<=[.!?])\s+/)
        .filter((sentence) => !looksLikeStat(sentence))
        .join(" ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n\n");
}

export const VERDICT_LABEL: Record<VerdictCall, string> = {
  make: "Make it",
  sharpen: "Make it, with a sharper angle",
  wait: "Wait",
  skip: "Skip it",
};

/** One line, at most `max` characters, cut at a word. */
export function oneLine(text: string, max = 100): string {
  return clipAt(text.replace(/\s+/g, " ").trim(), max);
}

function cleanBrief(brief: VideoBrief | null): VideoBrief | null {
  if (!brief || FORECAST.test(brief.promise)) return null;
  return {
    promise: oneLine(brief.promise),
    angle: FORECAST.test(brief.angle) ? "" : brief.angle,
    audience: brief.audience,
    // The points carry no citation, so they carry no statistic either.
    points: brief.points.filter((point) => !looksLikeStat(point) && !FORECAST.test(point)),
  };
}

function cleanVerdict(verdict: ResearchVerdict | null): ResearchVerdict | null {
  if (!verdict) return null;
  // No view or CTR forecasts, and no statistic the verdict cannot cite.
  const keep = (line: string) => !FORECAST.test(line) && !looksLikeStat(line);
  return {
    call: verdict.call,
    headline: keep(verdict.headline) ? verdict.headline : `${VERDICT_LABEL[verdict.call]}.`,
    for: verdict.for.filter(keep),
    against: verdict.against.filter(keep),
  };
}

export function buildTopicResearch(input: {
  topic: string;
  sources: NumberedSource[];
  videos: VideoCandidate[];
  learn: LearnResult | null;
  lens: LensResult | null;
  /** Shown as the full picture when the research model gave nothing. */
  facets: FacetNotes[];
  searches: number;
  now: Date;
}): TopicResearch {
  const byN = new Map(input.sources.map((row) => [row.n, row]));
  const cite = (n: number | null | undefined): number | null => (n != null && byN.has(n) ? n : null);
  const learn = learnHasContent(input.learn) ? input.learn : null;
  const lens = input.lens;

  const sections = learn
    ? learn.sections.flatMap((section) => {
        const cites = [...new Set(section.sources.map(cite).filter((n): n is number => n != null))];
        const body = cites.length ? section.body : dropUncitedStats(section.body);
        return body.length >= 40 ? [{ heading: section.heading, body, cites }] : [];
      })
    : input.facets
        .filter((facet) => facet.notes.trim().length >= 40)
        .map((facet) => ({ heading: facet.heading, body: clipAt(facet.notes.trim(), 3000), cites: facet.cites.filter((n) => byN.has(n)) }));

  const facts = (learn?.facts ?? []).flatMap((fact) => {
    const n = cite(fact.source);
    const stat = fact.kind === "Stat" || NUMBERISH.test(fact.text) || looksLikeStat(fact.text);
    // A statistic without a source we actually hold is exactly the invented number we refuse.
    if (n == null && stat) return [];
    return [{ text: fact.text, stat, cite: n }];
  });
  const sourced = <T extends { source: number | null }, U>(items: T[], map: (item: T, n: number) => U): U[] =>
    items.flatMap((item) => {
      const n = cite(item.source);
      return n == null ? [] : [map(item, n)];
    });

  const stories = (learn?.stories ?? []).flatMap((story) => {
    const n = cite(story.source);
    const text = n == null ? dropUncitedStats(story.text) : story.text;
    return text.length >= 20 ? [{ title: story.title, text, cite: n }] : [];
  });
  const myths = (lens?.myths ?? []).flatMap((myth) => {
    const n = cite(myth.source);
    const truth = n == null ? dropUncitedStats(myth.truth) : myth.truth;
    return truth.length >= 8 ? [{ myth: myth.myth, truth, cite: n }] : [];
  });
  const debates = (lens?.debates ?? []).flatMap((debate) => {
    const n = cite(debate.source);
    const sides = debate.sides
      .map((side) => ({ side: side.side, case: n == null ? dropUncitedStats(side.case) : side.case }))
      .filter((side) => side.case.length >= 8);
    return sides.length >= 2 ? [{ question: debate.question, sides, cite: n }] : [];
  });

  const byRef = new Map(input.videos.map((video) => [video.ref, video]));
  const strip = (video: VideoCandidate) => ({
    youtubeId: video.youtubeId,
    title: video.title,
    url: video.url,
    thumbUrl: video.thumbUrl,
    channel: video.channel,
    from: video.from,
  });
  const picked = new Set<string>();
  const videos: ResearchVideo[] = lens
    ? lens.videos.flatMap((row) => {
        const video = byRef.get(row.ref);
        if (!video || picked.has(row.ref)) return [];
        picked.add(row.ref);
        return [{ ...strip(video), covers: row.covers, gap: row.gap }];
      })
    : // No model to judge relevance: the creator's own link and Library matches only, unjudged.
      input.videos.filter((video) => video.from !== "web").map((video) => ({ ...strip(video), covers: "", gap: "" }));

  return {
    topic: input.topic,
    overview: learn?.overview ?? "",
    sections,
    terms: learn?.terms ?? [],
    timeline: sourced(learn?.timeline ?? [], (row, n) => ({ when: row.when, what: row.what, cite: n })),
    facts,
    stories,
    people: learn?.people ?? [],
    quotes: sourced(learn?.quotes ?? [], (row, n) => ({
      text: row.text.replace(/^["“”']+|["“”']+$/g, ""),
      who: row.who,
      cite: n,
    })),
    latest: sourced(learn?.latest ?? [], (row, n) => ({ when: row.when, what: row.what, cite: n })),
    hooks: sourced(lens?.hooks ?? [], (row, n) => ({ text: row.text, why: row.why, cite: n })),
    myths,
    debates,
    questions: lens?.questions ?? [],
    visuals: lens?.visuals ?? [],
    checkFirst: lens?.checkFirst ?? [],
    videos,
    angles: (lens?.angles ?? [])
      .filter((angle) => !FORECAST.test(`${angle.title} ${angle.pitch} ${angle.promise}`))
      .map((angle) => ({ title: angle.title, pitch: angle.pitch, ...(angle.promise ? { promise: oneLine(angle.promise) } : {}) })),
    brief: cleanBrief(lens?.brief ?? null),
    verdict: cleanVerdict(lens?.verdict ?? null),
    sources: input.sources.map((row) => ({ n: row.n, title: row.title, host: row.host, url: row.url, kind: row.kind })),
    coverage: {
      web: input.searches > 0,
      searches: input.searches,
      model: Boolean(learn || lens),
      asOf: input.now.toISOString(),
    },
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Reading helpers                                                                             */

export function researchHasContent(report: TopicResearch | null | undefined): boolean {
  if (!report) return false;
  return Boolean(
    report.overview ||
      report.sections.length ||
      report.facts.length ||
      report.hooks.length ||
      report.videos.length ||
      report.questions.length ||
      report.angles.length,
  );
}

function citeLabel(report: TopicResearch, n: number | null): string {
  if (n == null) return "";
  const row = report.sources.find((source) => source.n === n);
  return row ? ` [${n}]` : "";
}

/** The whole report as plain text (Copy research). */
export function researchReportText(report: TopicResearch): string {
  const out: string[] = [`Research: ${report.topic}`];
  const block = (title: string, lines: string[]) => {
    if (lines.length) out.push(`${title}\n${lines.join("\n")}`);
  };
  if (report.overview) out.push(report.overview);
  for (const section of report.sections) {
    out.push(`${section.heading}${section.cites.length ? ` [${section.cites.join(", ")}]` : ""}\n${section.body}`);
  }
  block("Key terms", report.terms.map((row) => `- ${row.term}: ${row.meaning}`));
  block("Timeline", report.timeline.map((row) => `- ${row.when}: ${row.what}${citeLabel(report, row.cite)}`));
  block("Facts and numbers", report.facts.map((row) => `- ${row.text}${citeLabel(report, row.cite)}`));
  block("Stories", report.stories.map((row) => `- ${row.title}: ${row.text}${citeLabel(report, row.cite)}`));
  block("Key people", report.people.map((row) => `- ${row.name}: ${row.who}`));
  block("Quotes", report.quotes.map((row) => `- “${row.text}” — ${row.who}${citeLabel(report, row.cite)}`));
  block("What's new", report.latest.map((row) => `- ${row.when}: ${row.what}${citeLabel(report, row.cite)}`));
  block("Hook material", report.hooks.map((row) => `- ${row.text}${citeLabel(report, row.cite)}${row.why ? ` (${row.why})` : ""}`));
  block("Myths", report.myths.map((row) => `- Myth: ${row.myth}\n  Truth: ${row.truth}${citeLabel(report, row.cite)}`));
  block(
    "Debates",
    report.debates.map((row) => `- ${row.question}\n${row.sides.map((side) => `  ${side.side}: ${side.case}`).join("\n")}`),
  );
  block("What viewers ask", report.questions.map((row) => `- ${row}`));
  block("Worth showing on screen", report.visuals.map((row) => `- ${row}`));
  block("Check before you say it", report.checkFirst.map((row) => `- ${row}`));
  block(
    "Videos already made",
    report.videos.map((row) => `- ${row.title} ${row.url}${row.covers ? `\n  Covers: ${row.covers}` : ""}${row.gap ? `\n  Gap: ${row.gap}` : ""}`),
  );
  block("Angles", report.angles.map((row) => `- ${row.title}: ${row.pitch}`));
  if (report.verdict) {
    const v = report.verdict;
    out.push(
      [
        `Should you make it? ${VERDICT_LABEL[v.call]}. ${v.headline}`,
        ...v.for.map((line) => `+ ${line}`),
        ...v.against.map((line) => `- ${line}`),
      ].join("\n"),
    );
  }
  block(
    "Sources",
    report.sources.map((row) => `[${row.n}] ${row.title}${row.url ? ` ${row.url}` : ""}`),
  );
  return out.join("\n\n");
}

/**
 * The research as Produce notes ("Make this video"): what Research and Script may build on, with
 * the source of every number so the Script engine can keep it.
 */
export function researchNotesForVideo(report: TopicResearch, max = 6000): string {
  const name = (n: number | null) => {
    const row = n == null ? null : report.sources.find((source) => source.n === n);
    return row ? ` (${row.kind === "web" ? row.host : row.title})` : "";
  };
  const lines: string[] = ["From my research:"];
  if (report.overview) lines.push(report.overview);
  const points = [
    ...report.hooks.map((row) => `- ${row.text}${name(row.cite)}`),
    ...report.facts.map((row) => `- ${row.text}${name(row.cite)}`),
    ...report.quotes.map((row) => `- “${row.text}” — ${row.who}${name(row.cite)}`),
    ...report.myths.map((row) => `- Myth: ${row.myth} Truth: ${row.truth}${name(row.cite)}`),
  ];
  if (points.length) lines.push(`Facts and quotes:\n${points.join("\n")}`);
  if (report.questions.length) lines.push(`Viewer questions:\n${report.questions.map((q) => `- ${q}`).join("\n")}`);
  const out = lines.join("\n\n");
  return out.length > max ? clipAt(out, max) : out;
}
