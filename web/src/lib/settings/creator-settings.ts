import "server-only";

import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { PRODUCTION_DEFAULTS, type ProductionSettings } from "@/lib/settings/production";
import { parseRecentPicks, pushRecentPick, type ContextRecentPick } from "@/lib/reference-library/context-chip";
import { parseTipsSeen, type TipId } from "@/lib/help/tips";

type ProductionPatch = Partial<Omit<ProductionSettings, "autoGenerateBroll">>;

/** The creator's production settings, with or without a connected channel. Defaults when never changed. */
export async function getProductionSettings(userId: string): Promise<ProductionSettings> {
  const [row] = await getDb()
    .select()
    .from(schema.creatorSettings)
    .where(eq(schema.creatorSettings.userId, userId))
    .limit(1);
  if (!row) return { ...PRODUCTION_DEFAULTS };
  return {
    useFaceOnThumbs: row.useFaceOnThumbs,
    suggestBroll: row.suggestBroll,
    autoGenerateBroll: false,
    filmCopyMode: row.filmCopyMode,
    includePublishSources: row.includePublishSources,
    extraSeoTags: row.extraSeoTags,
  };
}

export async function updateProductionSettings(userId: string, patch: ProductionPatch): Promise<void> {
  const set = { ...patch, updatedAt: new Date() };
  await getDb()
    .insert(schema.creatorSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: schema.creatorSettings.userId, set });
}

/** The context chip's Recent list, kept on the account so it follows the creator across browsers. */
export async function getContextRecent(userId: string): Promise<ContextRecentPick[]> {
  const [row] = await getDb()
    .select({ recent: schema.creatorSettings.contextRecent })
    .from(schema.creatorSettings)
    .where(eq(schema.creatorSettings.userId, userId))
    .limit(1);
  return parseRecentPicks(row?.recent);
}

export async function rememberContextPick(userId: string, pick: ContextRecentPick): Promise<ContextRecentPick[]> {
  const recent = pushRecentPick(await getContextRecent(userId), pick);
  const set = { contextRecent: recent, updatedAt: new Date() };
  await getDb()
    .insert(schema.creatorSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: schema.creatorSettings.userId, set });
  return recent;
}

/** Avatar Teal asked "Which channel is yours?" and the creator answered or skipped (once per account). */
export async function channelStepAnswered(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ at: schema.creatorSettings.channelStepAnsweredAt })
    .from(schema.creatorSettings)
    .where(eq(schema.creatorSettings.userId, userId))
    .limit(1);
  return Boolean(row?.at);
}

export async function markChannelStepAnswered(userId: string): Promise<void> {
  const set = { channelStepAnsweredAt: new Date(), updatedAt: new Date() };
  await getDb()
    .insert(schema.creatorSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: schema.creatorSettings.userId, set });
}

/** First-run tips this creator closed (any device). */
export async function getTipsSeen(userId: string): Promise<TipId[]> {
  const [row] = await getDb()
    .select({ seen: schema.creatorSettings.tipsSeen })
    .from(schema.creatorSettings)
    .where(eq(schema.creatorSettings.userId, userId))
    .limit(1);
  return parseTipsSeen(row?.seen);
}

/** Close one tip for good. Appends in SQL, so two tabs closing tips at once both stick. */
export async function markTipSeen(userId: string, tip: TipId): Promise<void> {
  const column = schema.creatorSettings.tipsSeen;
  const one = JSON.stringify([tip]);
  await getDb()
    .insert(schema.creatorSettings)
    .values({ userId, tipsSeen: [tip], updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schema.creatorSettings.userId,
      set: {
        tipsSeen: sql`case when ${column} @> ${one}::jsonb then ${column} else ${column} || ${one}::jsonb end`,
        updatedAt: new Date(),
      },
    });
}

/** Help → Show tips again. */
export async function resetTipsSeen(userId: string): Promise<void> {
  const set = { tipsSeen: [] as string[], updatedAt: new Date() };
  await getDb()
    .insert(schema.creatorSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: schema.creatorSettings.userId, set });
}
