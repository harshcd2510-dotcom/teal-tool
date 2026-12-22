import { eq } from "drizzle-orm";
import { getDb, schema } from "../db/index.ts";
import { loadVerifiedLessons } from "../brain/lessons.ts";
import { assembleIntelligence, readChannelFacts } from "../intelligence/assemble.ts";
import type { CatalogIntelligenceRow, IntelligenceBundle } from "../intelligence/types.ts";
import { listDoctorMessages } from "./store.ts";
import { loadMyChannelPublicProfile, publicProfileBrief, publicProfileClaims } from "../reference-library/public-profile.ts";
import type { DoctorMessageRecord } from "./types.ts";

export type DoctorSurface = {
  hasChannel: boolean;
  channelId: string | null;
  channelTitle: string | null;
  bundle: IntelligenceBundle;
  catalog: CatalogIntelligenceRow[];
  /** Channel learning setting; Rescue peers follow it. */
  learnFromNonPublic: boolean;
  /** Messages of the open chat (empty for a new chat). */
  messages: DoctorMessageRecord[];
  /** The open chat, or null when this is a new chat. */
  threadId: string | null;
  /**
   * YouTube isn't connected but My channels has an entry: a model-only brief of that channel's
   * public profile (channel context spec §5). Null when connected, Memory is off, or nothing is cached.
   */
  publicBrief: string | null;
  /** Name of the public-profile channel, for the brief and the copy. */
  publicChannelTitle: string | null;
};

export async function loadDoctorSurface(
  userId: string,
  /** `threadId`: a chat id; null = new chat; omitted = latest chat. */
  input: { memoryOn: boolean; threadId?: string | null } = { memoryOn: true },
): Promise<DoctorSurface> {
  const memoryOn = input.memoryOn !== false;
  const db = getDb();
  const [channel] = await db
    .select({
      id: schema.channels.id,
      title: schema.channels.title,
      learnFromNonPublic: schema.channels.learnFromNonPublic,
    })
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);
  if (!channel) {
    const profile = memoryOn ? await loadMyChannelPublicProfile(db, userId) : null;
    const bundle = assembleIntelligence({ memoryOn: Boolean(profile) });
    // Saved per creator (null channel) until YouTube is connected.
    const messages = await listDoctorMessages({ userId, channelId: null, threadId: input.threadId });
    return {
      hasChannel: false,
      channelId: null,
      channelTitle: null,
      bundle: profile ? { ...bundle, claims: [...bundle.claims, ...publicProfileClaims(profile)] } : bundle,
      catalog: [],
      learnFromNonPublic: false,
      messages,
      threadId: messages[0]?.threadId ?? null,
      publicBrief: profile ? publicProfileBrief(profile) : null,
      publicChannelTitle: profile?.title ?? null,
    };
  }

  const [profile] = memoryOn
    ? await db
        .select()
        .from(schema.brainProfiles)
        .where(eq(schema.brainProfiles.channelId, channel.id))
        .limit(1)
    : [undefined];
  const lessons = memoryOn ? await loadVerifiedLessons(channel.id) : [];
  const catalogRows = await db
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
    .where(eq(schema.youtubeVideos.channelId, channel.id));
  const catalog: CatalogIntelligenceRow[] = catalogRows.map((row) => ({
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
  const bundle = assembleIntelligence({
    channelId: channel.id,
    memoryOn,
    facts:
      memoryOn && profile
        ? readChannelFacts(
            channel.id,
            (profile.packagingJson as Record<string, unknown>) ?? {},
            (profile.contentJson as Record<string, unknown>) ?? {},
          )
        : null,
    lessons,
  });
  const messages = await listDoctorMessages({ userId, channelId: channel.id, threadId: input.threadId });
  return {
    hasChannel: true,
    channelId: channel.id,
    channelTitle: channel.title,
    bundle,
    catalog: memoryOn ? catalog : [],
    learnFromNonPublic: channel.learnFromNonPublic,
    messages,
    threadId: messages[0]?.threadId ?? null,
    publicBrief: null,
    publicChannelTitle: null,
  };
}
