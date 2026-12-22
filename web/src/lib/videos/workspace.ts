import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { billingSnapshot, getOrCreateUsage } from "@/lib/usage/broll-generations";
import { BROLL_INCLUDED_GENS } from "@/lib/constants";
import { identityEngine } from "@/lib/engines/identity";
import { getVideoIdentityOverride, loadIdentityForUser } from "@/lib/identity/store";
import { getProductionSettings } from "@/lib/settings/creator-settings";
import type { VideoIdentityOverride } from "@/lib/identity";
import { getOwnedVideo } from "@/lib/videos/access";
import { PUBLISH_CATALOG_LIMIT, type PublishCatalogRow } from "@/lib/videos/publish";
import type { RescueCatalogRow } from "@/lib/videos/rescue";
import type { YoutubeCatalogFacts } from "@/lib/videos/results-copy";
import { summarizeReach } from "@/lib/youtube/reach";

async function resolvedIdentity(userId: string, videoId: string) {
  const production = await getProductionSettings(userId);
  return loadIdentityForUser({ userId, videoId, channelFaceFallback: production.useFaceOnThumbs });
}

type OwnedVideo = NonNullable<Awaited<ReturnType<typeof getOwnedVideo>>>;
type VideoRow = typeof schema.videos.$inferSelect;
type PackageRow = typeof schema.packages.$inferSelect;
type SectionRow = typeof schema.sections.$inferSelect;
type MomentRow = typeof schema.brollMoments.$inferSelect;
type InterventionRow = typeof schema.interventions.$inferSelect;
type LessonRow = typeof schema.lessons.$inferSelect;
type WorkspaceOwner = Omit<OwnedVideo, "video">;
type RescueVideoRow = Omit<VideoRow, "kind"> & { kind: "rescue" };
type StandardVideoRow = Omit<VideoRow, "kind"> & {
  kind: Exclude<VideoRow["kind"], "rescue">;
};
type ReachSummary = ReturnType<typeof summarizeReach>;
type IdentitySummary = ReturnType<typeof identityEngine>;
type BillingSummary = ReturnType<typeof billingSnapshot>;

export type RescueWorkspaceData = WorkspaceOwner & {
  video: RescueVideoRow;
  packages: PackageRow[];
  interventions: InterventionRow[];
  catalog: RescueCatalogRow | null;
  reach: ReachSummary;
  chosen: PackageRow | null;
  identity: IdentitySummary;
  identityCount: number;
};

export type StandardWorkspaceData = WorkspaceOwner & {
  video: StandardVideoRow;
  packages: PackageRow[];
  sections: SectionRow[];
  broll: MomentRow[];
  interventions: InterventionRow[];
  lessons: LessonRow[];
  catalog: YoutubeCatalogFacts | null;
  publishCatalog: PublishCatalogRow[];
  chosen: PackageRow | null;
  identity: IdentitySummary;
  identityCount: number;
  identityOverride: VideoIdentityOverride;
  reach: ReachSummary;
  billing: BillingSummary;
};

export function isRescueWorkspace(
  data: RescueWorkspaceData | StandardWorkspaceData,
): data is RescueWorkspaceData {
  return data.video.kind === "rescue";
}

export async function loadVideoWorkspace(
  userId: string,
  videoId: string,
): Promise<RescueWorkspaceData | StandardWorkspaceData | null> {
  const owned = await getOwnedVideo(userId, videoId);
  if (!owned) return null;

  if (owned.video.kind === "rescue") {
    return loadRescueWorkspace(owned);
  }

  return loadStandardVideoWorkspace(owned, userId, videoId);
}

async function loadStandardVideoWorkspace(
  owned: NonNullable<Awaited<ReturnType<typeof getOwnedVideo>>>,
  userId: string,
  videoId: string,
): Promise<StandardWorkspaceData> {

  const db = getDb();
  const youtubeVideoId = owned.video.youtubeVideoId;
  const channelId = owned.channel?.id ?? null;
  const emptyCatalog: YoutubeCatalogFacts[] = [];
  const emptyReach: Array<{
    youtubeVideoId: string;
    impressions: number;
    impressionsCtr: number | null;
    trafficSourceType: string;
  }> = [];
  const [packages, sections, broll, interventions, identityRefs, usage, lessons, catalogRows, publishCatalog, reachRows, identityOverride] =
    await Promise.all([
      db.select().from(schema.packages).where(eq(schema.packages.videoId, videoId)),
      db.select().from(schema.sections).where(eq(schema.sections.videoId, videoId)),
      db.select().from(schema.brollMoments).where(eq(schema.brollMoments.videoId, videoId)),
      db.select().from(schema.interventions).where(eq(schema.interventions.videoId, videoId)),
      db.select().from(schema.identityRefs).where(eq(schema.identityRefs.userId, userId)),
      channelId ? getOrCreateUsage(channelId) : Promise.resolve(null),
      db.select().from(schema.lessons).where(eq(schema.lessons.videoId, videoId)),
      youtubeVideoId && channelId
        ? db
            .select({
              youtubeVideoId: schema.youtubeVideos.youtubeVideoId,
              title: schema.youtubeVideos.title,
              viewCount: schema.youtubeVideos.viewCount,
              avgViewPercentage: schema.youtubeVideos.avgViewPercentage,
            })
            .from(schema.youtubeVideos)
            .where(
              and(
                eq(schema.youtubeVideos.channelId, channelId),
                eq(schema.youtubeVideos.youtubeVideoId, youtubeVideoId),
              ),
            )
            .limit(1)
        : Promise.resolve(emptyCatalog),
      channelId
        ? db
            .select({
              youtubeVideoId: schema.youtubeVideos.youtubeVideoId,
              title: schema.youtubeVideos.title,
              publishedAt: schema.youtubeVideos.publishedAt,
            })
            .from(schema.youtubeVideos)
            .where(eq(schema.youtubeVideos.channelId, channelId))
            .orderBy(sql`${schema.youtubeVideos.publishedAt} DESC NULLS LAST`)
            .limit(PUBLISH_CATALOG_LIMIT)
        : Promise.resolve([] as PublishCatalogRow[]),
      youtubeVideoId && channelId
        ? db
            .select({
              youtubeVideoId: schema.reachDaily.youtubeVideoId,
              impressions: schema.reachDaily.impressions,
              impressionsCtr: schema.reachDaily.impressionsCtr,
              trafficSourceType: schema.reachDaily.trafficSourceType,
            })
            .from(schema.reachDaily)
            .where(
              and(
                eq(schema.reachDaily.channelId, channelId),
                eq(schema.reachDaily.youtubeVideoId, youtubeVideoId),
              ),
            )
        : Promise.resolve(emptyReach),
      getVideoIdentityOverride(videoId),
    ]);

  const orderedPackages = packages.slice().sort((a, b) => a.slot.localeCompare(b.slot));
  const orderedSections = sections.slice().sort((a, b) => a.idx - b.idx);
  const orderedInterventions = interventions
    .slice()
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const orderedLessons = lessons
    .slice()
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const chosen =
    orderedPackages.find((item) => item.chosen) ??
    orderedPackages.find((item) => item.recommended) ??
    orderedPackages[0] ??
    null;
  // Ready means the face would be used for this Video now (toggles, its override, "Your face", Face card approval).
  const identity = identityEngine(await resolvedIdentity(userId, videoId));

  return {
    ...owned,
    video: {
      ...owned.video,
      kind: owned.video.kind as Exclude<(typeof schema.videos.$inferSelect)["kind"], "rescue">,
    } as StandardVideoRow,
    packages: orderedPackages,
    sections: orderedSections,
    broll,
    interventions: orderedInterventions,
    lessons: orderedLessons,
    catalog: catalogRows[0] ?? null,
    reach: summarizeReach(reachRows),
    publishCatalog,
    chosen,
    identity,
    identityCount: identityRefs.length,
    identityOverride,
    billing: billingSnapshot(
      usage ?? { includedQuota: BROLL_INCLUDED_GENS, used: 0, extraPacksPurchased: 0 },
    ),
  };
}

async function loadRescueWorkspace(
  owned: NonNullable<Awaited<ReturnType<typeof getOwnedVideo>>>,
): Promise<RescueWorkspaceData> {
  const db = getDb();
  const youtubeVideoId = owned.video.youtubeVideoId;
  const channelId = owned.channel?.id ?? null;
  const emptyCatalog: RescueCatalogRow[] = [];
  const emptyReach: Array<{
    youtubeVideoId: string;
    impressions: number;
    impressionsCtr: number | null;
    trafficSourceType: string;
  }> = [];

  const [packages, interventions, identityRefs, catalogRows, reachRows] = await Promise.all([
    db.select().from(schema.packages).where(eq(schema.packages.videoId, owned.video.id)),
    db
      .select()
      .from(schema.interventions)
      .where(eq(schema.interventions.videoId, owned.video.id)),
    db.select().from(schema.identityRefs).where(eq(schema.identityRefs.userId, owned.video.userId)),
    youtubeVideoId && channelId
      ? db
          .select({
            youtubeVideoId: schema.youtubeVideos.youtubeVideoId,
            title: schema.youtubeVideos.title,
            thumbUrl: schema.youtubeVideos.thumbUrl,
            publishedAt: schema.youtubeVideos.publishedAt,
            privacyStatus: schema.youtubeVideos.privacyStatus,
            viewCount: schema.youtubeVideos.viewCount,
            avgViewPercentage: schema.youtubeVideos.avgViewPercentage,
          })
          .from(schema.youtubeVideos)
          .where(
            and(
              eq(schema.youtubeVideos.channelId, channelId),
              eq(schema.youtubeVideos.youtubeVideoId, youtubeVideoId),
            ),
          )
          .limit(1)
      : Promise.resolve(emptyCatalog),
    youtubeVideoId && channelId
      ? db
          .select({
            youtubeVideoId: schema.reachDaily.youtubeVideoId,
            impressions: schema.reachDaily.impressions,
            impressionsCtr: schema.reachDaily.impressionsCtr,
            trafficSourceType: schema.reachDaily.trafficSourceType,
          })
          .from(schema.reachDaily)
          .where(
            and(
              eq(schema.reachDaily.channelId, channelId),
              eq(schema.reachDaily.youtubeVideoId, youtubeVideoId),
            ),
          )
      : Promise.resolve(emptyReach),
  ]);

  const orderedPackages = packages.slice().sort((a, b) => a.slot.localeCompare(b.slot));
  const orderedInterventions = interventions
    .slice()
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const chosen = orderedPackages.find((item) => item.chosen) ?? null;
  const identity = identityEngine(await resolvedIdentity(owned.video.userId, owned.video.id));

  return {
    ...owned,
    video: { ...owned.video, kind: "rescue" as const } as RescueVideoRow,
    packages: orderedPackages,
    interventions: orderedInterventions,
    catalog: catalogRows[0] ?? null,
    reach: summarizeReach(reachRows),
    chosen,
    identity,
    identityCount: identityRefs.length,
  };
}
