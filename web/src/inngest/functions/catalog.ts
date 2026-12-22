import { eq, isNotNull } from "drizzle-orm";
import { addConnectedChannelToMyChannels } from "@/lib/reference-library/my-channels";
import { getDb, schema } from "@/lib/db";
import { inngest } from "@/inngest/client";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { getOwnedChannel } from "@/lib/youtube/channel-access";
import { googleAccessStatus, withGoogleToken } from "@/inngest/functions/google-access";
import {
  isGoogleAccessLost,
  listMineChannel,
  listMineVideosSearch,
  listPlaylistItems,
  listVideos,
} from "@/lib/youtube/client";
import {
  emptyKindCounts,
  mergeKindCounts,
  persistCatalogItems,
  type PlaylistItemsPage,
  type SearchListPage,
  pruneCatalogMissing,
  SEARCH_SUPPLEMENT_MAX_PAGES,
  videoIdsFromPlaylistPage,
  videoIdsFromSearchPage,
  type YoutubeVideoResource,
} from "@/lib/youtube/catalog";
import { OAUTH_V1_SCOPES } from "@/lib/youtube/scopes";

export const channelConnected = inngest.createFunction(
  { id: "channel-connected", triggers: [{ event: "youtube/channel.connected" }] },
  async ({ event, step }) => {
    const userId = event.data.userId as string;
    const access = await step.run("access-check", () => googleAccessStatus(userId));
    if (access === "missing") return { skipped: "no_google_token" };
    if (access === "lost") return { skipped: "google_access_lost" };

    const channel = await step.run("youtube-mine", () => withGoogleToken(userId, listMineChannel));
    if (!channel) return { skipped: "no_channel" };

    const db = getDb();
    const saved = await step.run("upsert-channel", async () => {
      const [existing] = await db
        .select()
        .from(schema.channels)
        .where(eq(schema.channels.userId, userId))
        .limit(1);
      const youtubeChannelId = channel.id as string;
      const values = {
        userId,
        youtubeChannelId,
        title: channel.snippet?.title ?? "YouTube channel",
        customUrl: channel.snippet?.customUrl ?? null,
        uploadsPlaylistId: channel.contentDetails?.relatedPlaylists?.uploads ?? null,
        oauthScopes: OAUTH_V1_SCOPES.split(" "),
      };
      if (existing) {
        if (existing.youtubeChannelId !== youtubeChannelId) {
          const [updated] = await db.transaction(async (tx) => {
            // Facts and reporting jobs belong to the previous YouTube channel, not this one.
            await tx.delete(schema.youtubeVideos).where(eq(schema.youtubeVideos.channelId, existing.id));
            await tx.delete(schema.reachDaily).where(eq(schema.reachDaily.channelId, existing.id));
            await tx.delete(schema.retentionPoints).where(eq(schema.retentionPoints.channelId, existing.id));
            await tx.delete(schema.captionCues).where(eq(schema.captionCues.channelId, existing.id));
            await tx.delete(schema.brainProfiles).where(eq(schema.brainProfiles.channelId, existing.id));
            return tx
              .update(schema.channels)
              .set({
                ...values,
                reportingJobBasicId: null,
                reportingJobCombinedId: null,
                reachReadyAt: null,
                brainReadyAt: null,
                captionsReadyAt: null,
              })
              .where(eq(schema.channels.id, existing.id))
              .returning();
          });
          return updated;
        }
        const [updated] = await db
          .update(schema.channels)
          .set(values)
          .where(eq(schema.channels.id, existing.id))
          .returning();
        return updated;
      }
      const [created] = await db.insert(schema.channels).values(values).returning();
      return created;
    });

    // The connected channel joins My channels (spec 2026-10-04 §2). Never fails the connect.
    await step.run("my-channels", async () => {
      try {
        await addConnectedChannelToMyChannels(db, userId, saved.youtubeChannelId);
      } catch (error) {
        console.error("Could not add the connected channel to My channels", safeErrorDetail(error));
      }
    });

    await step.sendEvent("kick-ingest", [
      { name: "youtube/catalog.sync", data: { userId, channelId: saved.id } },
      { name: "youtube/reporting.ensure-jobs", data: { userId, channelId: saved.id } },
    ]);

    return {
      channelId: saved.id,
      youtubeChannelId: saved.youtubeChannelId,
      title: saved.title,
      customUrl: saved.customUrl,
    };
  },
);

/**
 * Daily catalog refresh: the catalog no longer waits for the next sign-in.
 * One `youtube/catalog.sync` per connected channel reuses the sign-in path (catalog → hold/retention →
 * Brain); channels without Reach reporting jobs also retry `ensure-jobs`. Lost Google access is skipped
 * inside each channel's run.
 */
export const catalogRefreshDaily = inngest.createFunction(
  { id: "catalog-refresh-daily", triggers: [{ cron: "0 6 * * *" }] },
  async ({ step }) => {
    const plan = await step.run("connected-channels", async () => {
      const rows = await getDb()
        .select({
          id: schema.channels.id,
          userId: schema.channels.userId,
          reportingJobBasicId: schema.channels.reportingJobBasicId,
          reportingJobCombinedId: schema.channels.reportingJobCombinedId,
        })
        .from(schema.channels)
        .where(isNotNull(schema.channels.uploadsPlaylistId));
      return { day: new Date().toISOString().slice(0, 10), channels: rows };
    });
    if (plan.channels.length === 0) return { sent: 0 };
    const events = plan.channels.flatMap((channel) => {
      const data = { userId: channel.userId, channelId: channel.id };
      const out: Array<{
        name: "youtube/catalog.sync" | "youtube/reporting.ensure-jobs";
        id: string;
        data: typeof data;
      }> = [
        // Event ids make a retried cron run idempotent (one refresh per channel per day).
        { name: "youtube/catalog.sync", id: `catalog-daily-${channel.id}-${plan.day}`, data },
      ];
      if (!channel.reportingJobBasicId && !channel.reportingJobCombinedId) {
        out.push({
          name: "youtube/reporting.ensure-jobs",
          id: `reporting-daily-${channel.id}-${plan.day}`,
          data,
        });
      }
      return out;
    });
    await step.sendEvent("kick-daily-refresh", events);
    return { sent: plan.channels.length };
  },
);

export const catalogSync = inngest.createFunction(
  {
    id: "catalog-sync",
    concurrency: [{ key: "event.data.channelId", limit: 1 }],
    throttle: { key: "event.data.channelId", limit: 4, period: "1h" },
    triggers: [{ event: "youtube/catalog.sync" }],
  },
  async ({ event, step }) => {
    const { userId, channelId } = event.data as { userId: string; channelId: string };
    const access = await step.run("access-check", () => googleAccessStatus(userId));
    if (access === "missing") return { skipped: "no_google_token" };
    if (access === "lost") return { skipped: "google_access_lost" };

    const channel = await getOwnedChannel(userId, channelId);
    if (!channel?.uploadsPlaylistId) return { skipped: "no_uploads_playlist" };

    const playlistIds: string[] = [];
    let pageToken: string | undefined;
    let lastToken: string | undefined;
    let playlistPages = 0;
    let playlistReportedTotal: number | null = null;

    do {
      const currentToken: string | undefined = pageToken;
      const page = await step.run(`playlist-page-${playlistPages}`, async () => {
        try {
          const payload: PlaylistItemsPage = await withGoogleToken(userId, (token) =>
            listPlaylistItems(token, channel.uploadsPlaylistId!, currentToken),
          );
          return { accessLost: false, ...videoIdsFromPlaylistPage(payload) };
        } catch (error) {
          // Revoked grant with a still-unexpired token: skip quietly, the creator must Reconnect.
          if (isGoogleAccessLost((error as { cause?: unknown })?.cause)) {
            return { accessLost: true, ids: [] as string[], nextPageToken: undefined, reportedTotal: 0 };
          }
          throw error;
        }
      });
      if (page.accessLost) return { skipped: "google_access_lost" };
      playlistPages += 1;
      if (playlistReportedTotal == null) playlistReportedTotal = page.reportedTotal;
      playlistIds.push(...page.ids);
      if (page.nextPageToken && page.nextPageToken === lastToken) break;
      lastToken = page.nextPageToken;
      pageToken = page.nextPageToken;
    } while (pageToken);

    const searchIds: string[] = [];
    let searchPages = 0;
    let searchReportedTotal: number | null = null;
    let searchFailed = false;
    let searchCapped = false;
    pageToken = undefined;
    lastToken = undefined;

    do {
      const currentToken: string | undefined = pageToken;
      const page = await step.run(`search-page-${searchPages}`, async () => {
        try {
          const payload: SearchListPage = await withGoogleToken(userId, (token) =>
            listMineVideosSearch(token, currentToken),
          );
          return { ok: true as const, ...videoIdsFromSearchPage(payload) };
        } catch (error) {
          console.error("search.list forMine supplement failed", safeErrorDetail(error));
          return { ok: false as const, ids: [] as string[], nextPageToken: undefined, reportedTotal: 0 };
        }
      });
      if (!page.ok) {
        searchFailed = true;
        break;
      }
      searchPages += 1;
      if (searchReportedTotal == null) searchReportedTotal = page.reportedTotal;
      searchIds.push(...page.ids);
      if (page.nextPageToken && page.nextPageToken === lastToken) break;
      lastToken = page.nextPageToken;
      pageToken = page.nextPageToken;
      if (pageToken && searchPages >= SEARCH_SUPPLEMENT_MAX_PAGES) {
        searchCapped = true;
        break;
      }
    } while (pageToken);

    const ids = [...new Set([...playlistIds, ...searchIds])];
    let upserted = 0;
    let counts = emptyKindCounts();

    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const persisted = await step.run(`videos-chunk-${i}`, async () => {
        const payload = await withGoogleToken(userId, (token) => listVideos(token, chunk));
        return persistCatalogItems(channelId, (payload.items ?? []) as YoutubeVideoResource[]);
      });
      upserted += persisted.upserted;
      counts = mergeKindCounts(counts, persisted.counts);
    }

    let removed = 0;
    if (!searchFailed && !searchCapped) {
      removed = await step.run("prune-stale", () => pruneCatalogMissing(channelId, ids));
    }

    await step.sendEvent("after-catalog", [
      { name: "youtube/analytics.retention", data: { userId, channelId } },
      { name: "youtube/brain.recompute", data: { channelId } },
    ]);

    return {
      youtubeChannelId: channel.youtubeChannelId,
      title: channel.title,
      playlistPages,
      playlistReportedTotal,
      searchPages,
      searchReportedTotal,
      searchFailed,
      searchCapped,
      collected: ids.length,
      fetched: upserted,
      upserted,
      counts,
      removed,
    };
  },
);
