import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { presignGet, r2Configured } from "@/lib/r2";
import { getDb, schema } from "@/lib/db";
import {
  MIN_LESSON_EVIDENCE,
  MIN_VIDEO_IMPRESSIONS,
} from "@/lib/intelligence/thresholds";
import {
  hydrateProduceProgress,
  type ProduceProgress,
} from "@/lib/videos/produce-progress";
import { formatStoredCtr } from "@/lib/youtube/ctr";

export const HOME_VIDEO_LIMIT = 8;

export type VideoListItem = {
  id: string;
  topicInput: string;
  status: (typeof schema.videos.$inferSelect)["status"];
  kind: (typeof schema.videos.$inferSelect)["kind"];
  youtubeVideoId: string | null;
  createdAt: Date;
  updatedAt: Date;
  chosenTitle: string | null;
  thumbnailUrl?: string | null;
  thumbnailStored?: boolean;
  produceProgress: ProduceProgress | null;
};

export function kindLabel(kind: VideoListItem["kind"]) {
  switch (kind) {
    case "rescue":
      return "Rescue";
    case "partial_tool":
      return "Partial tool";
    default:
      return "Next";
  }
}

export function readHoldFacts(contentJson: unknown): {
  holdMedian: number | null;
  holdMedianShort: number | null;
  holdMedianRegular: number | null;
  holdNShort: number;
  holdNRegular: number;
  mixed: boolean;
} {
  const empty = {
    holdMedian: null,
    holdMedianShort: null,
    holdMedianRegular: null,
    holdNShort: 0,
    holdNRegular: 0,
    mixed: false,
  };
  if (
    !contentJson ||
    typeof contentJson !== "object" ||
    Array.isArray(contentJson)
  )
    return empty;
  const row = contentJson as Record<string, unknown>;
  const num = (value: unknown): number | null => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };
  const holdMedianShort = num(row.holdMedianShort);
  const holdMedianRegular = num(row.holdMedianRegular);
  return {
    holdMedian: num(row.holdMedian),
    holdMedianShort,
    holdMedianRegular,
    holdNShort: Math.max(0, Math.floor(num(row.holdNShort) ?? 0)),
    holdNRegular: Math.max(0, Math.floor(num(row.holdNRegular) ?? 0)),
    mixed:
      row.holdFormatsMixed === true ||
      (holdMedianShort != null && holdMedianRegular != null),
  };
}

/** Honest Channel Brain copy. Replays are catalog, not the learning set. Never one mixed hold ladder. */
export function brainLearningSentence(
  publicCatalogN: number,
  hold: ReturnType<typeof readHoldFacts> | number | null,
  learningN?: number | null,
) {
  const catalog = Math.max(0, Math.floor(publicCatalogN));
  const learn =
    learningN != null && Number.isFinite(learningN)
      ? Math.max(0, Math.floor(learningN))
      : catalog;
  const noun = learn === 1 ? "video" : "videos";
  const learning =
    learningN != null && learn !== catalog
      ? `Catalog has ${catalog} public rows. Learning from ${learn} public regular+Shorts.`
      : `Learning from ${learn} public catalog ${noun}.`;
  const facts =
    hold == null || typeof hold === "number"
      ? {
          holdMedian: typeof hold === "number" ? hold : null,
          holdMedianShort: null as number | null,
          holdMedianRegular: null as number | null,
          holdNShort: 0,
          holdNRegular: 0,
          mixed: false,
        }
      : hold;
  const parts: string[] = [];
  if (
    facts.holdMedianShort != null &&
    facts.holdNShort >= MIN_LESSON_EVIDENCE
  ) {
    parts.push(
      `Shorts median hold ${Math.round(facts.holdMedianShort)}% (n=${facts.holdNShort}).`,
    );
  }
  if (
    facts.holdMedianRegular != null &&
    facts.holdNRegular >= MIN_LESSON_EVIDENCE
  ) {
    parts.push(
      `Long-form median hold ${Math.round(facts.holdMedianRegular)}% (n=${facts.holdNRegular}).`,
    );
  }
  if (
    parts.length === 0 &&
    !facts.mixed &&
    facts.holdMedian != null &&
    Number.isFinite(facts.holdMedian) &&
    learn >= MIN_LESSON_EVIDENCE
  ) {
    parts.push(
      `Median hold on the learning set is ${Math.round(facts.holdMedian)}%.`,
    );
  }
  if (facts.mixed && parts.length > 0) parts.push("Not one ladder.");
  return parts.length > 0 ? `${learning} ${parts.join(" ")}` : learning;
}

export function brainReachSentence(packagingJson: unknown): string {
  if (
    !packagingJson ||
    typeof packagingJson !== "object" ||
    Array.isArray(packagingJson)
  )
    return "";
  const row = packagingJson as Record<string, unknown>;
  const num = (value: unknown): number | null => {
    if (typeof value === "number" && Number.isFinite(value) && value !== 0)
      return value;
    return null;
  };
  const mixed = row.formatsMixed === true;
  const formatLine = (
    label: string,
    impressions: number | null,
    n: number,
    browse: number | null,
    search: number | null,
  ) => {
    if (
      impressions == null ||
      impressions < MIN_VIDEO_IMPRESSIONS ||
      n < MIN_LESSON_EVIDENCE
    )
      return null;
    const browseLabel = formatStoredCtr(browse);
    const searchLabel = formatStoredCtr(search);
    const parts = [
      browseLabel ? `browse CTR ${browseLabel}` : null,
      searchLabel ? `search CTR ${searchLabel}` : null,
    ].filter(Boolean);
    if (parts.length === 0) return null;
    return `${label} ${parts.join(" · ")}`;
  };
  if (mixed) {
    const kinds =
      row.learningKindCounts &&
      typeof row.learningKindCounts === "object" &&
      !Array.isArray(row.learningKindCounts)
        ? (row.learningKindCounts as Record<string, number>)
        : {};
    const lines = [
      formatLine(
        "Shorts",
        num(row.reachImpressionsShort),
        Math.floor(kinds.short ?? 0),
        num(row.browseCtrMedianShort),
        num(row.searchCtrMedianShort),
      ),
      formatLine(
        "long-form",
        num(row.reachImpressionsRegular),
        Math.floor(kinds.regular ?? 0),
        num(row.browseCtrMedianRegular),
        num(row.searchCtrMedianRegular),
      ),
    ].filter(Boolean);
    if (lines.length === 0) return "";
    return ` YouTube Reach · ${lines.join(" · ")} (stored fact, not a forecast).`;
  }
  const impressions = num(row.reachImpressions);
  if (impressions == null || impressions < MIN_VIDEO_IMPRESSIONS) return "";
  const browse = formatStoredCtr(num(row.browseCtrMedian));
  const search = formatStoredCtr(num(row.searchCtrMedian));
  if (!browse && !search) return "";
  return ` YouTube Reach${browse ? ` · browse CTR ${browse}` : ""}${search ? ` · search CTR ${search}` : ""} (stored fact, not a forecast).`;
}

export function matchedCopy(youtubeVideoId: string | null) {
  return youtubeVideoId ? "Matched to YouTube" : "Not matched to YouTube";
}

function formatDay(value: Date) {
  return value.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatVideoWhen(updatedAt: Date, createdAt: Date) {
  const updated = formatDay(updatedAt);
  const created = formatDay(createdAt);
  if (updated === created) return `Updated ${updated}`;
  return `Updated ${updated} · created ${created}`;
}

export async function countPublicCatalogVideos(channelId: string) {
  const db = getDb();
  const [row] = await db
    .select({
      n: sql<number>`count(*) filter (where coalesce(${schema.youtubeVideos.privacyStatus}, ${schema.youtubeVideos.visibility}::text) = 'public')::int`,
    })
    .from(schema.youtubeVideos)
    .where(eq(schema.youtubeVideos.channelId, channelId));
  return Number(row?.n ?? 0);
}

async function hydrateVideoListItems(
  videos: Array<typeof schema.videos.$inferSelect>,
): Promise<VideoListItem[]> {
  if (videos.length === 0) return [];
  const db = getDb();
  const chosenRows = await db
    .select({
      videoId: schema.packages.videoId,
      title: schema.packages.title,
      thumbR2Key: schema.packages.thumbR2Key,
    })
    .from(schema.packages)
    .where(
      and(
        inArray(
          schema.packages.videoId,
          videos.map((video) => video.id),
        ),
        eq(schema.packages.chosen, true),
      ),
    );

  const chosenTitleByVideo = new Map<string, string>();
  for (const row of chosenRows) {
    if (!chosenTitleByVideo.has(row.videoId))
      chosenTitleByVideo.set(row.videoId, row.title);
  }

  const thumbnails = new Map<string, string>();
  if (r2Configured())
    await Promise.all(
      chosenRows.map(async (row) => {
        if (!row.thumbR2Key) return;
        try {
          thumbnails.set(row.videoId, await presignGet(row.thumbR2Key));
        } catch {
          /* Stored preview may be temporarily unavailable. */
        }
      }),
    );
  return videos.map((video) => ({
    id: video.id,
    topicInput: video.topicInput,
    status: video.status,
    kind: video.kind,
    youtubeVideoId: video.youtubeVideoId,
    createdAt: video.createdAt,
    updatedAt: video.updatedAt,
    chosenTitle: chosenTitleByVideo.get(video.id) ?? null,
    thumbnailUrl: thumbnails.get(video.id) ?? null,
    thumbnailStored: chosenRows.some(
      (row) => row.videoId === video.id && Boolean(row.thumbR2Key),
    ),
    produceProgress: hydrateProduceProgress({
      produceProgressJson: video.produceProgressJson,
      status: video.status,
      researchJson: video.researchJson,
      kitJson: video.kitJson,
    }),
  }));
}

export async function listChannelVideos(
  channelId: string,
  options?: { limit?: number },
) {
  const db = getDb();
  const query = db
    .select()
    .from(schema.videos)
    .where(eq(schema.videos.channelId, channelId))
    .orderBy(desc(schema.videos.updatedAt), desc(schema.videos.createdAt));
  const videos =
    options?.limit != null ? await query.limit(options.limit) : await query;
  return hydrateVideoListItems(videos);
}

export async function listUserVideos(
  userId: string,
  options?: { limit?: number },
) {
  const db = getDb();
  const query = db
    .select()
    .from(schema.videos)
    .where(eq(schema.videos.userId, userId))
    .orderBy(desc(schema.videos.updatedAt), desc(schema.videos.createdAt));
  const videos =
    options?.limit != null ? await query.limit(options.limit) : await query;
  return hydrateVideoListItems(videos);
}
