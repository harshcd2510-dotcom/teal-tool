import { z } from "zod";
import { completeJson, llmConfigured } from "../llm/index.ts";
import { baselinesByChannel, readingFor } from "./breakout.ts";
import { ReferenceLibraryError } from "./errors.ts";
import {
  collectionItems,
  formatLibraryAskAnswer,
  getCollectionVideosEvidence,
  searchCollectionEvidence,
  trackedChannelYoutubeIds,
} from "./retrieve.ts";
import { listDiscoveredVideosForChannels, listLibrary, type LibraryDb } from "./store.ts";
import type { LibraryAskResult, PublicYoutubeMetadata, RetrievedLibraryHit } from "./types.ts";

export type LibraryAskCompleter = (input: { system: string; user: string }) => Promise<unknown>;
type HitWithReading = RetrievedLibraryHit & { readingLabel: string | null };

const answerSchema = z.object({ answer: z.string().trim().min(1).max(6000) });

export async function retrieveLibraryCollection(
  db: LibraryDb,
  userId: string,
  input: { collectionId: string; query?: string },
): Promise<{
  collectionName: string;
  hits: RetrievedLibraryHit[];
  availableCount: number;
  discovered: PublicYoutubeMetadata[];
}> {
  const snapshot = await listLibrary(db, userId);
  const collection = snapshot.collections.find((row) => row.id === input.collectionId);
  if (!collection) throw new ReferenceLibraryError("Collection not found.", "not_found");
  const items = collectionItems(snapshot, input.collectionId);
  const discovered = await listDiscoveredVideosForChannels(db, trackedChannelYoutubeIds(items));
  const availableCount = items.length + discovered.length;
  const hits = input.query?.trim()
    ? searchCollectionEvidence({
        query: input.query,
        items,
        discovered,
        publicByYoutubeId: snapshot.publicByYoutubeId,
      })
    : getCollectionVideosEvidence({
        items,
        discovered,
        publicByYoutubeId: snapshot.publicByYoutubeId,
      });
  return { collectionName: collection.name, hits, availableCount, discovered };
}

export function libraryAskPrompt(input: { collectionName: string; query: string; hits: HitWithReading[] }) {
  const system = [
    "You are Teal, a warm, sharp friend who studies YouTube with this creator.",
    "Answer from the videos listed. Be specific (name videos and channels), short by default, deeper if asked.",
    "Write readable Markdown (short paragraphs, bullets, bold for key points).",
    'Return JSON only: {"answer": string}',
  ].join("\n");
  const lines = input.hits.map(
    (hit) =>
      `- ${hit.title}${hit.channelTitle ? ` · ${hit.channelTitle}` : ""}${hit.readingLabel ? ` · ${hit.readingLabel}` : ""}${hit.publishedAt ? ` · ${hit.publishedAt.toISOString().slice(0, 10)}` : ""}${hit.notes ? ` · note: ${hit.notes}` : ""}`,
  );
  const user = [
    `Collection: ${input.collectionName}`,
    `Videos:\n${lines.join("\n") || "(none yet)"}`,
    `Creator asks: ${input.query.trim() || "What's working here lately?"}`,
  ].join("\n\n");
  return { system, user };
}

export function libraryAskCompleter(): LibraryAskCompleter | null {
  // Budget and the creator's pool are enforced inside completeJson; its refusal falls back like any failure.
  if (!llmConfigured()) return null;
  return (input) => completeJson<unknown>({ ...input, schemaName: "libraryAsk", task: "doctor", tier: "instant" });
}

export async function askLibraryCollection(
  db: LibraryDb,
  userId: string,
  input: { collectionId: string; query: string },
  complete: LibraryAskCompleter | null = libraryAskCompleter(),
): Promise<LibraryAskResult> {
  const retrieved = await retrieveLibraryCollection(db, userId, input);
  const now = new Date();
  const baselines = baselinesByChannel(retrieved.discovered, now);
  const byId = new Map(retrieved.discovered.map((row) => [row.youtubeId, row]));
  const withReadings: HitWithReading[] = retrieved.hits.map((hit) => {
    const pub = hit.youtubeId ? byId.get(hit.youtubeId) : undefined;
    const reading = pub ? readingFor(pub, pub.channelYoutubeId ? baselines.get(pub.channelYoutubeId) : undefined, now) : null;
    return { ...hit, readingLabel: reading?.label ?? null };
  });
  let answer: string | null = null;
  if (complete && withReadings.length > 0) {
    try {
      const parsed = answerSchema.safeParse(
        await complete(libraryAskPrompt({ collectionName: retrieved.collectionName, query: input.query, hits: withReadings })),
      );
      if (parsed.success) answer = parsed.data.answer;
    } catch {
      answer = null;
    }
  }
  return {
    answer:
      answer ??
      formatLibraryAskAnswer({
        collectionName: retrieved.collectionName,
        query: input.query,
        retrieved: retrieved.hits,
        availableCount: retrieved.availableCount,
      }),
    retrieved: retrieved.hits,
    collectionName: retrieved.collectionName,
    availableCount: retrieved.availableCount,
    usedRetrieveCap: retrieved.hits.length,
  };
}
