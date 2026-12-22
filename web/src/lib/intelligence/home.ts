import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { assembleIntelligence, readChannelFacts } from "./assemble.ts";
import { recommendForHome } from "./recommend.ts";
import type { CatalogIntelligenceRow, IntelligenceRecommendation } from "./types.ts";

export async function listHomeRecommendations(
  channelId: string | null,
): Promise<IntelligenceRecommendation[]> {
  if (!channelId) {
    return recommendForHome({
      bundle: assembleIntelligence({ memoryOn: false }),
      catalog: [],
    });
  }

  const db = getDb();
  const [profileRows, channelRows, catalog] = await Promise.all([
    db
      .select()
      .from(schema.brainProfiles)
      .where(eq(schema.brainProfiles.channelId, channelId))
      .limit(1),
    db
      .select({ learnFromNonPublic: schema.channels.learnFromNonPublic })
      .from(schema.channels)
      .where(eq(schema.channels.id, channelId))
      .limit(1),
    db
      .select({
        youtubeVideoId: schema.youtubeVideos.youtubeVideoId,
        title: schema.youtubeVideos.title,
        catalogKind: schema.youtubeVideos.catalogKind,
        durationS: schema.youtubeVideos.durationS,
        privacyStatus: schema.youtubeVideos.privacyStatus,
        viewCount: schema.youtubeVideos.viewCount,
        avgViewPercentage: schema.youtubeVideos.avgViewPercentage,
        publishedAt: schema.youtubeVideos.publishedAt,
        thumbUrl: schema.youtubeVideos.thumbUrl,
      })
      .from(schema.youtubeVideos)
      .where(eq(schema.youtubeVideos.channelId, channelId)),
  ]);
  const profile = profileRows[0] ?? null;

  const facts = profile
    ? readChannelFacts(
        channelId,
        (profile.packagingJson as Record<string, unknown>) ?? {},
        (profile.contentJson as Record<string, unknown>) ?? {},
      )
    : null;
  const bundle = assembleIntelligence({
    channelId,
    memoryOn: true,
    facts,
  });
  const rows: CatalogIntelligenceRow[] = catalog.map((row) => ({
    youtubeVideoId: row.youtubeVideoId,
    title: row.title,
    catalogKind: row.catalogKind,
    durationS: row.durationS,
    privacyStatus: row.privacyStatus,
    viewCount: row.viewCount,
    avgViewPercentage: row.avgViewPercentage,
    publishedAt: row.publishedAt,
    thumbUrl: row.thumbUrl,
  }));
  return recommendForHome({ bundle, catalog: rows, learnFromNonPublic: channelRows[0]?.learnFromNonPublic });
}
