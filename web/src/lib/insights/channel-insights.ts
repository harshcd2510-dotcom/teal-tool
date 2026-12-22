import { recommendRescue, type RescueOptions } from "../intelligence/recommend.ts";
import { MIN_LESSON_EVIDENCE } from "../intelligence/thresholds.ts";
import type { CatalogIntelligenceRow } from "../intelligence/types.ts";

/**
 * Insights turn synced catalog + reach facts into things a creator can act on.
 * Raw per-video numbers stay in YouTube Studio; every insight here is a
 * reading of those numbers through how YouTube recommends videos
 * (Browse = thumbnail pull, Search = title intent, Suggested = follow-on).
 */

export type InsightTone = "fix" | "win" | "pattern" | "watch";

export type InsightAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "rescue"; label: string; youtubeVideoId: string };

export type ChannelInsight = {
  id: string;
  tone: InsightTone;
  title: string;
  body: string;
  /** Short context chips, never a table of numbers. */
  proof: string[];
  /** Video titles the insight is about, when it names specific uploads. */
  videos?: string[];
  action?: InsightAction;
};

export type InsightReachSource = { type: string; label: string; impressions: number };

export type InsightInput = {
  catalog: CatalogIntelligenceRow[];
  reach: {
    browseCtr: number | null;
    searchCtr: number | null;
    sources: InsightReachSource[];
  };
  lessons: Array<{ id: string; kind: string; belief: string; evidenceN: number; confidence: string }>;
  now?: Date;
  /** Channel learning setting; Rescue peers follow it (private/unlisted only when on). */
  learnFromNonPublic?: boolean;
};

const DAY = 86_400_000;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function times(ratio: number) {
  return ratio >= 1.95 ? `${Math.round(ratio)}×` : `${ratio.toFixed(1)}×`;
}

function publicWithHold(catalog: CatalogIntelligenceRow[], kind: "regular" | "short") {
  return catalog
    .filter(
      (row) =>
        row.privacyStatus === "public" &&
        row.catalogKind === kind &&
        row.avgViewPercentage != null,
    )
    .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
}

function rescueInsight(catalog: CatalogIntelligenceRow[], options: RescueOptions): ChannelInsight | null {
  const picks = recommendRescue(catalog, undefined, options);
  if (picks.length === 0) return null;
  const first = picks[0]!;
  return {
    id: "rescue",
    tone: "fix",
    title:
      picks.length === 1
        ? "One video deserves a second chance"
        : `${picks.length} videos deserve a second chance`,
    body: "People who clicked stayed longer than usual, but too few clicked. YouTube keeps testing a video when its package improves — a new title and thumbnail can wake it up.",
    proof: ["Good hold, low clicks"],
    videos: picks.slice(0, 3).map((pick) => pick.title),
    action:
      picks.length === 1 && first.youtubeVideoId
        ? { kind: "rescue", label: "Fix the packaging", youtubeVideoId: first.youtubeVideoId }
        : { kind: "link", label: "Open Rescue", href: "/rescue" },
  };
}

function ctrGapInsight(browse: number | null, search: number | null): ChannelInsight | null {
  if (browse == null || search == null || browse <= 0 || search <= 0) return null;
  if (browse < search * 0.6) {
    return {
      id: "browse-gap",
      tone: "fix",
      title: "Your thumbnails lose on the Home feed",
      body: "People who search for you click. People scrolling Home don’t — and Home is where YouTube finds new viewers. Browse needs a bolder thumbnail and a curiosity-first title.",
      proof: [`Search clicks ${times(search / browse)} more than Browse`],
      action: { kind: "link", label: "Try new packaging", href: "/tools/packaging" },
    };
  }
  if (search < browse * 0.6) {
    return {
      id: "search-gap",
      tone: "fix",
      title: "Search viewers skip your titles",
      body: "Home-feed viewers click you, but searchers don’t. Search rewards titles that say exactly what people type — lead with the plain words, then the hook.",
      proof: [`Browse clicks ${times(browse / search)} more than Search`],
      action: { kind: "link", label: "Rework titles", href: "/tools/metadata" },
    };
  }
  return null;
}

const SOURCE_READS: Record<string, { title: string; body: string; tone: InsightTone }> = {
  Suggested: {
    tone: "pattern",
    title: "You grow through Suggested",
    body: "Most people find you next to other videos — often your own. Follow-ups and series to your best uploads ride this the furthest.",
  },
  Search: {
    tone: "pattern",
    title: "You’re a search channel",
    body: "Most discovery starts with a query. Evergreen topics and clear, searchable titles keep paying off for months.",
  },
  Browse: {
    tone: "win",
    title: "The Home feed likes you",
    body: "Most reach comes from Browse, so YouTube already trusts your packaging. Keep thumbnails recognisable from video to video.",
  },
};

function sourceMixInsight(sources: InsightReachSource[]): ChannelInsight | null {
  const counted = sources.filter((source) => source.label !== "Combined" && source.impressions > 0);
  const total = counted.reduce((sum, source) => sum + source.impressions, 0);
  if (total < 1000 || counted.length === 0) return null;
  const top = counted[0]!;
  const share = top.impressions / total;
  const read = SOURCE_READS[top.label];
  if (!read || share < 0.45) return null;
  return {
    id: `source-${top.label.toLowerCase()}`,
    tone: read.tone,
    title: read.title,
    body: read.body,
    proof: [`${Math.round(share * 100)}% of reach from ${top.label}`],
  };
}

function bestHoldInsight(catalog: CatalogIntelligenceRow[]): ChannelInsight | null {
  const longs = publicWithHold(catalog, "regular");
  if (longs.length < MIN_LESSON_EVIDENCE) return null;
  const typical = median(longs.map((row) => row.avgViewPercentage!));
  if (typical == null || typical <= 0) return null;
  const best = [...longs].sort((a, b) => b.avgViewPercentage! - a.avgViewPercentage!)[0]!;
  const lift = best.avgViewPercentage! / typical;
  if (lift < 1.25) return null;
  return {
    id: "best-hold",
    tone: "win",
    title: "This one kept people watching",
    body: "Watch time is what YouTube rewards after the click. Reuse this video’s opening, pacing and topic angle in your next one.",
    proof: [`Held ${times(lift)} your usual`],
    videos: [best.title],
    action: { kind: "link", label: "Make a follow-up", href: `/tools/ideas?topic=${encodeURIComponent(`A follow-up to “${best.title}”`)}` },
  };
}

function holdTrendInsight(catalog: CatalogIntelligenceRow[]): ChannelInsight | null {
  const longs = publicWithHold(catalog, "regular");
  if (longs.length < 8) return null;
  const recent = median(longs.slice(0, 4).map((row) => row.avgViewPercentage!));
  const before = median(longs.slice(4, 16).map((row) => row.avgViewPercentage!));
  if (recent == null || before == null || before <= 0) return null;
  const change = recent / before;
  if (change <= 0.85) {
    return {
      id: "hold-down",
      tone: "watch",
      title: "Recent videos lose people sooner",
      body: "Your last four uploads hold viewers for less of the video than before. Check the first 30 seconds — does the opening deliver what the title promised?",
      proof: ["Last 4 vs the 12 before"],
      action: { kind: "link", label: "Tighten a hook", href: "/tools/script" },
    };
  }
  if (change >= 1.15) {
    return {
      id: "hold-up",
      tone: "win",
      title: "Your recent videos hold better",
      body: "Whatever changed in your last four uploads is working. Keep the structure and test it on a bigger topic.",
      proof: ["Last 4 vs the 12 before"],
    };
  }
  return null;
}

function shortsVsLongInsight(catalog: CatalogIntelligenceRow[]): ChannelInsight | null {
  const shorts = publicWithHold(catalog, "short");
  const longs = publicWithHold(catalog, "regular");
  if (shorts.length < 3 || longs.length < 3) return null;
  const shortViews = median(shorts.map((row) => row.viewCount ?? 0));
  const longViews = median(longs.map((row) => row.viewCount ?? 0));
  if (!shortViews || !longViews) return null;
  if (shortViews > longViews * 3) {
    return {
      id: "shorts-bridge",
      tone: "pattern",
      title: "Shorts reach far more people",
      body: "Shorts are discovered in a separate feed, and those viewers rarely cross over on their own. Point your best Shorts at a related long video to pull them across.",
      proof: [`Shorts reach ${times(shortViews / longViews)} more`],
    };
  }
  return null;
}

function cadenceInsight(catalog: CatalogIntelligenceRow[], now: Date): ChannelInsight | null {
  const latest = catalog
    .filter((row) => row.privacyStatus === "public" && row.publishedAt)
    .map((row) => row.publishedAt!.getTime())
    .sort((a, b) => b - a)[0];
  if (!latest) return null;
  const weeks = Math.floor((now.getTime() - latest) / (7 * DAY));
  if (weeks < 5) return null;
  return {
    id: "cadence",
    tone: "watch",
    title: `${weeks} weeks since your last upload`,
    body: "Returning viewers drift when the feed goes quiet. You don’t need a strict schedule — just a next video.",
    proof: [],
    action: { kind: "link", label: "Start one", href: "/" },
  };
}

function lessonInsights(lessons: InsightInput["lessons"]): ChannelInsight[] {
  return lessons.slice(0, 3).map((lesson) => ({
    id: `lesson-${lesson.id}`,
    tone: "pattern" as const,
    title: lesson.belief,
    body: "",
    proof: [`Seen across ${lesson.evidenceN} videos`, `${lesson.confidence} confidence`],
  }));
}

const TONE_ORDER: Record<InsightTone, number> = { fix: 0, watch: 1, win: 2, pattern: 3 };

export function buildChannelInsights(input: InsightInput): ChannelInsight[] {
  const now = input.now ?? new Date();
  const out = [
    rescueInsight(input.catalog, { now, learnFromNonPublic: input.learnFromNonPublic }),
    ctrGapInsight(input.reach.browseCtr, input.reach.searchCtr),
    holdTrendInsight(input.catalog),
    cadenceInsight(input.catalog, now),
    bestHoldInsight(input.catalog),
    sourceMixInsight(input.reach.sources),
    shortsVsLongInsight(input.catalog),
    ...lessonInsights(input.lessons),
  ].filter((item): item is ChannelInsight => item != null);
  return out.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);
}

/** Enough public uploads for the catalog-based readings to mean something. */
export function insightsNeedMoreVideos(catalog: CatalogIntelligenceRow[]): boolean {
  return catalog.filter((row) => row.privacyStatus === "public").length < MIN_LESSON_EVIDENCE;
}
