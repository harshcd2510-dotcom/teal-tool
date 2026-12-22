import { formatImpressions, formatStoredCtr } from "@/lib/youtube/reach";

export type YoutubeCatalogFacts = {
  youtubeVideoId: string;
  title: string;
  viewCount: number | null;
  avgViewPercentage: number | null;
};

export type InterventionCopyInput = {
  stage: "recommended" | "chose" | "changed" | "published" | "metrics" | "lesson";
  block: "package" | "title" | "thumb" | "hook" | "section" | "broll" | "publish" | "research" | "edit" | "kit";
  actor: "system" | "user" | "ask";
  beforeJson: unknown;
  afterJson: unknown;
};

export const RESULTS_HONESTY =
  "CTR is packaging (Reach file, ~48h). Retention is content. Studio Test & Compare winner is watch-time share.";

export const CATALOG_STATS_PENDING = "Reach/retention not in yet — syncing, not invented.";

export const NO_LESSON_YET = "No lesson yet. It lands after Reach + retention, not from a toast.";

export function resultsNarrative(video: {
  kind: "next" | "rescue" | "partial_tool";
  youtubeVideoId: string | null;
}) {
  if (video.kind === "rescue" && video.youtubeVideoId) {
    return "This Video is a new package for an already-published YouTube id. Charts wait for Reach after you run Studio Test & Compare and come back.";
  }
  if (!video.youtubeVideoId) {
    return "The intervention log already exists. Match a published YouTube id to learn — we will not invent CTR or lift.";
  }
  return "This Video is matched to a YouTube id. Views and hold below are catalog facts when they exist, not forecasts.";
}

export function catalogStatLines(catalog: YoutubeCatalogFacts | null) {
  if (!catalog) {
    return { title: null as string | null, views: null as string | null, hold: null as string | null, pending: true };
  }
  const views =
    catalog.viewCount == null
      ? null
      : `${new Intl.NumberFormat("en-US").format(catalog.viewCount)} views`;
  const hold =
    catalog.avgViewPercentage == null ? null : `${Math.round(catalog.avgViewPercentage)}% held`;
  return {
    title: catalog.title,
    views,
    hold,
    pending: views == null || hold == null,
  };
}

export function actorCopy(actor: InterventionCopyInput["actor"]) {
  if (actor === "user") return "you";
  if (actor === "ask") return "Ask Teal";
  return "system";
}

export function formatInterventionAt(at: Date) {
  return at.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function interventionTimelineCopy(item: InterventionCopyInput) {
  return interventionSentence(item);
}

export function lessonKindCopy(kind: "packaging" | "content" | "structure") {
  if (kind === "packaging") return "Packaging";
  if (kind === "content") return "Content";
  return "Structure";
}

export function lessonConfidenceCopy(confidence: "low" | "medium" | "high") {
  return `${confidence} confidence`;
}

export function lessonAppliedCopy(applied: boolean) {
  return applied ? "Applied on later Cuts" : "Not applied yet";
}

function interventionSentence(item: InterventionCopyInput) {
  const after = record(item.afterJson);
  const before = record(item.beforeJson);

  if (item.stage === "recommended" && item.block === "package") {
    const titles = packageTitles(item.afterJson);
    if (titles.length > 0) return `Recommended packages: ${titles.map(quote).join("; ")}.`;
    return "Recommended a package set.";
  }
  if (item.stage === "recommended" && item.block === "hook") {
    const title = str(after?.title);
    return title ? `Recommended hook ${quote(title)}.` : "Recommended a hook.";
  }
  if (item.stage === "chose" && item.block === "package") {
    const title = str(after?.title);
    const job = str(after?.job);
    if (title && job) return `Chose ${quote(title)} for ${job}.`;
    if (title) return `Chose ${quote(title)}.`;
    return "Chose a package.";
  }
  if (item.stage === "changed" && item.block === "title") {
    const from = str(before?.title);
    const to = str(after?.title);
    if (from && to && from !== to) return `Changed title from ${quote(from)} to ${quote(to)}.`;
    if (to) return `Changed title to ${quote(to)}.`;
    return "Changed the title.";
  }
  if (item.stage === "changed" && item.block === "thumb") {
    return "Changed the thumbnail.";
  }
  if (item.stage === "changed" && (item.block === "hook" || item.block === "section")) {
    const lockedBefore = bool(before?.locked);
    const lockedAfter = bool(after?.locked);
    const idx = num(after?.idx) ?? num(before?.idx);
    const target = item.block === "hook" ? "the hook" : idx == null ? "a section" : `section ${idx}`;
    if (lockedBefore === false && lockedAfter === true) return `Locked ${target}.`;
    if (lockedBefore === true && lockedAfter === false) return `Unlocked ${target}.`;
    return item.block === "hook" ? "Rewrote the hook." : `Changed ${target}.`;
  }
  if (item.stage === "changed" && item.block === "broll") {
    const kind = str(after?.kind);
    if (kind === "film") return "Marked a filmed B-roll moment ready.";
    if (after && "generationsUsed" in after) return "Generated a B-roll clip.";
    return "Changed a B-roll moment.";
  }
  if (item.stage === "changed" && item.block === "publish") {
    if (str(after?.likeness) === "approved") {
      return "Approved likeness for this Publish kit.";
    }
    return "Changed the publish kit.";
  }
  if (item.stage === "changed" && item.block === "research") {
    return "Updated the Research tray. Script left alone.";
  }
  if (item.stage === "changed" && item.block === "edit") {
    return "Updated the Edit Plan. Spoken script left alone.";
  }
  if (item.stage === "changed" && item.block === "kit") {
    return "Updated the Kit Deck. Spoken script left alone.";
  }
  if (item.stage === "published") {
    const youtubeVideoId = str(after?.youtubeVideoId);
    return youtubeVideoId
      ? `Matched published YouTube id ${youtubeVideoId}.`
      : "Matched a published YouTube id.";
  }
  if (item.stage === "metrics") {
    const impressions = num(after?.impressions);
    const hold = num(after?.hold);
    const browse = formatStoredCtr(typeof after?.browseCtr === "number" ? after.browseCtr : null);
    const search = formatStoredCtr(typeof after?.searchCtr === "number" ? after.searchCtr : null);
    const parts = [
      impressions != null && impressions > 0 ? `${formatImpressions(impressions)} thumbnail impressions` : null,
      browse ? `browse CTR ${browse}` : null,
      search ? `search CTR ${search}` : null,
      hold != null ? `${Math.round(hold)}% held` : null,
    ].filter(Boolean);
    if (parts.length === 0) return "Logged stored Reach and retention facts. Nothing invented.";
    return `Logged stored facts · ${parts.join(" · ")}. Not a forecast.`;
  }
  if (item.stage === "lesson") {
    return "Recorded a lesson from stored Reach and retention on this Video.";
  }
  return `${capitalize(item.stage)} ${item.block}.`;
}

function packageTitles(value: unknown) {
  if (!Array.isArray(value)) {
    const single = str(record(value)?.title);
    return single ? [single] : [];
  }
  return value
    .map((item) => str(record(item)?.title))
    .filter((title): title is string => Boolean(title));
}

function record(value: unknown) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function str(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function num(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function bool(value: unknown) {
  return typeof value === "boolean" ? value : null;
}

function quote(value: string) {
  return `“${value}”`;
}

function capitalize(value: string) {
  return value ? `${value[0]!.toUpperCase()}${value.slice(1)}` : value;
}
