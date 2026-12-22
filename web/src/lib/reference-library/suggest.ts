import { eq } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema.ts";
import { completeJson, llmCallsAllowed, llmConfigured } from "../llm/index.ts";
import { channelSearchResultFromSnapshot, YoutubeQuotaError } from "../youtube/public-data.ts";
import { ReferenceLibraryError } from "./errors.ts";
import { collectionItems } from "./retrieve.ts";
import { searchChannelsForTrack } from "./search.ts";
import { getFreshPublicCache, listLibrary, putPublicCache, type LibraryDb } from "./store.ts";
import { MY_CHANNELS_ROLE, type ChannelSearchResult, type YoutubePublicSnapshot } from "./types.ts";

export const SUGGEST_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
export const SUGGEST_MIN_VERIFIED = 6;
/** An empty result may retry sooner than a full list, but never on every visit (quota). */
export const SUGGEST_EMPTY_RETRY_MS = 24 * 60 * 60 * 1000;
const MAX_SHOWN = 8;

export type SuggestProposal = { candidates: Array<{ handle: string; name: string }>; topicQuery: string };
export type SuggestDeps = {
  propose: (input: {
    collectionName: string;
    tracked: Array<{ title: string; handle: string | null }>;
    identity: string | null;
  }) => Promise<SuggestProposal | null>;
  byHandles: (handles: string[]) => Promise<YoutubePublicSnapshot[]>;
  byName: (query: string) => Promise<string[]>;
  byIds: (ids: string[]) => Promise<YoutubePublicSnapshot[]>;
};

const proposalSchema = z.object({
  topicQuery: z.string().trim().min(2).max(80),
  candidates: z
    .array(z.object({ handle: z.string().trim().min(2).max(60), name: z.string().trim().min(1).max(100) }))
    .max(12),
});

/** Teal names candidate channels; every one is verified against YouTube before it is shown. */
export const proposeSuggestionsWithLlm: SuggestDeps["propose"] = async (input) => {
  if (!llmConfigured() || !(await llmCallsAllowed())) return null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await completeJson<unknown>({
        system:
          'You know YouTube well. Suggest real, currently active YouTube channels a creator should study. Return JSON only: {"topicQuery": string, "candidates": [{"handle": "@handle", "name": string}]}. Up to 12 candidates. Only channels you are confident exist, with their real @handle. topicQuery is a 2–5 word YouTube search for this niche.',
        user: [
          `Collection: ${input.collectionName}`,
          input.tracked.length
            ? `Already tracked:\n${input.tracked.map((c) => `- ${c.title}${c.handle ? ` (${c.handle})` : ""}`).join("\n")}`
            : "No channels tracked yet.",
          input.identity ? `The creator:\n${input.identity}` : null,
          "Suggest similar channels that are not already tracked.",
        ]
          .filter(Boolean)
          .join("\n\n"),
        schemaName: "librarySuggest",
        task: "research",
        tier: "instant",
      });
      const parsed = proposalSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
    } catch {
      /* one retry */
    }
  }
  return null;
};

async function requireOwnedCollection(db: LibraryDb, userId: string, collectionId: string) {
  const snapshot = await listLibrary(db, userId);
  const collection = snapshot.collections.find((row) => row.id === collectionId);
  if (!collection) throw new ReferenceLibraryError("Collection not found.", "not_found");
  return { snapshot, collection };
}

async function resultsFor(db: LibraryDb, ids: string[]): Promise<ChannelSearchResult[]> {
  const out: ChannelSearchResult[] = [];
  for (const id of ids) {
    const cached = await getFreshPublicCache(db, id);
    if (!cached) continue;
    out.push({
      youtubeId: id,
      title: cached.title ?? id,
      handle: cached.handle ?? null,
      thumbUrl: cached.thumbUrl,
      subscriberCount: cached.subscriberCount ?? null,
    });
  }
  return out;
}

function trackedChannelIds(snapshot: Awaited<ReturnType<typeof listLibrary>>): Set<string> {
  return new Set(
    snapshot.items.filter((item) => item.kind === "channel" && item.youtubeId).map((item) => item.youtubeId as string),
  );
}

/** Stored ids minus anything the creator has tracked since the list was generated. */
async function storedSuggestions(db: LibraryDb, collectionId: string, tracked: Set<string>) {
  const [row] = await db
    .select()
    .from(schema.librarySuggestions)
    .where(eq(schema.librarySuggestions.collectionId, collectionId))
    .limit(1);
  if (!row) return { channels: [] as ChannelSearchResult[], generatedAt: null };
  const ids = row.channelYoutubeIds.filter((id) => !tracked.has(id));
  return { channels: await resultsFor(db, ids), generatedAt: row.generatedAt };
}

export async function listCollectionSuggestions(
  db: LibraryDb,
  userId: string,
  collectionId: string,
): Promise<{ channels: ChannelSearchResult[]; generatedAt: Date | null }> {
  const { snapshot } = await requireOwnedCollection(db, userId, collectionId);
  return storedSuggestions(db, collectionId, trackedChannelIds(snapshot));
}

export async function refreshCollectionSuggestions(
  db: LibraryDb,
  userId: string,
  collectionId: string,
  input: { identity: string | null; ownedChannelYoutubeIds: string[]; force?: boolean },
  deps: SuggestDeps | null,
  at: Date = new Date(),
): Promise<{ status: "ok" | "fresh" | "unavailable" | "resting"; channels: ChannelSearchResult[] }> {
  const { snapshot, collection } = await requireOwnedCollection(db, userId, collectionId);
  // My channels is the creator's own channels: suggesting other creators there makes no sense.
  if (collection.role === MY_CHANNELS_ROLE) return { status: "fresh", channels: [] };
  const trackedIds = trackedChannelIds(snapshot);
  const existing = await storedSuggestions(db, collectionId, trackedIds);
  // At most one regeneration per week while a list exists (even when forced from the UI),
  // and at most one per day while it is empty.
  if (existing.generatedAt) {
    const age = at.getTime() - existing.generatedAt.getTime();
    const cooldown = existing.channels.length > 0 ? SUGGEST_REFRESH_MS : SUGGEST_EMPTY_RETRY_MS;
    if (age < cooldown) return { status: "fresh", channels: existing.channels };
  }
  if (!deps) return { status: "unavailable", channels: existing.channels };

  const tracked = collectionItems(snapshot, collectionId).filter((item) => item.kind === "channel");
  const excluded = new Set([...trackedIds, ...input.ownedChannelYoutubeIds]);
  try {
    const proposal = await deps.propose({
      collectionName: collection.name,
      tracked: tracked.map((item) => {
        const pub = item.youtubeId ? snapshot.publicByYoutubeId[item.youtubeId] : undefined;
        return { title: item.title || pub?.title || item.url || "channel", handle: pub?.handle ?? null };
      }),
      identity: input.identity,
    });
    const verified = proposal ? await deps.byHandles(proposal.candidates.map((c) => c.handle)) : [];
    for (const row of verified) await putPublicCache(db, row);
    let chosen: ChannelSearchResult[] = verified
      .filter((row) => !excluded.has(row.youtubeId))
      .map(channelSearchResultFromSnapshot);
    if (chosen.length < SUGGEST_MIN_VERIFIED && proposal?.topicQuery) {
      // Same shared cache + per-user daily cap as the Track search box.
      const topic = await searchChannelsForTrack(db, userId, proposal.topicQuery, {
        byName: deps.byName,
        byIds: deps.byIds,
        byHandle: async () => null,
        byVideoId: async () => null,
      }, at);
      if (topic.status === "resting") throw new YoutubeQuotaError();
      if (topic.status === "ok") chosen = [...chosen, ...topic.results.filter((row) => !excluded.has(row.youtubeId))];
    }
    const unique = [...new Map(chosen.map((row) => [row.youtubeId, row])).values()].slice(0, MAX_SHOWN);
    const ids = unique.map((row) => row.youtubeId);
    await db
      .insert(schema.librarySuggestions)
      .values({ collectionId, channelYoutubeIds: ids, generatedAt: at })
      .onConflictDoUpdate({
        target: schema.librarySuggestions.collectionId,
        set: { channelYoutubeIds: ids, generatedAt: at },
      });
    return { status: "ok", channels: unique };
  } catch (error) {
    if (error instanceof YoutubeQuotaError) return { status: "resting", channels: existing.channels };
    throw error;
  }
}
