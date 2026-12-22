import type { IntelligenceClaim } from "../intelligence/types.ts";
import { assertReferenceClaims } from "./boundary.ts";
import { channelBaselines, readingFor } from "./breakout.ts";
import { buildPublicChannelProfile, type PublicChannelProfile } from "./public-profile.ts";
import { searchCollectionEvidence } from "./retrieve.ts";
import { retrievedHitsToClaims } from "./retrieved-claims.ts";
import {
  LIBRARY_RETRIEVE_CAP,
  type PublicYoutubeMetadata,
  type ReferenceItemRecord,
  type RetrievedLibraryHit,
} from "./types.ts";

/**
 * The context chip's per-message budget:
 * however big the selection, at most 5 channels, 12 videos across them, and one profile
 * paragraph per channel. A 200-channel collection costs the same per message as 5.
 */
export const CONTEXT_CHANNEL_CAP = 5;
export const CONTEXT_VIDEO_CAP = LIBRARY_RETRIEVE_CAP;
/** Breakouts newer than this lift a channel's rank. */
const RECENT_BREAKOUT_DAYS = 60;
const DAY = 86_400_000;

/**
 * `youtubeChannelIds`: channels added "just for this message" — read from the shared public cache,
 * never saved to a collection (the creator still owns nothing new in Library).
 */
export type ContextSelection = { collectionIds: string[]; itemIds: string[]; youtubeChannelIds?: string[] };

const YOUTUBE_CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

/** A chip pick the account remembers under Recent (a Library collection or channel). */
export type ContextRecentPick = { kind: "collection" | "channel"; id: string };
export const CONTEXT_RECENT_MAX = 3;

/** Keeps only well-formed picks (the column is JSON). */
export function parseRecentPicks(value: unknown): ContextRecentPick[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (row): row is ContextRecentPick =>
        Boolean(row) &&
        (row.kind === "collection" || row.kind === "channel") &&
        typeof row.id === "string" &&
        row.id.length > 0 &&
        row.id.length <= 64,
    )
    .map((row) => ({ kind: row.kind, id: row.id }))
    .slice(0, CONTEXT_RECENT_MAX);
}

/** The newest pick first, no duplicates, at most 3. */
export function pushRecentPick(list: unknown, pick: ContextRecentPick): ContextRecentPick[] {
  return [pick, ...parseRecentPicks(list).filter((row) => row.id !== pick.id)].slice(0, CONTEXT_RECENT_MAX);
}

/** The chip posts `contextCollectionId` / `contextItemId`; ids are checked against the creator's Library later. */
export function parseContextSelection(formData: FormData): ContextSelection {
  const read = (name: string) => [
    ...new Set(
      formData
        .getAll(name)
        .map((value) => String(value).trim())
        .filter((value) => value.length > 0 && value.length <= 64),
    ),
  ].slice(0, 16);
  return {
    collectionIds: read("contextCollectionId"),
    itemIds: read("contextItemId"),
    youtubeChannelIds: read("contextYoutubeId").filter((id) => YOUTUBE_CHANNEL_ID.test(id)).slice(0, CONTEXT_CHANNEL_CAP),
  };
}

export function isEmptySelection(selection: ContextSelection): boolean {
  return (
    selection.collectionIds.length === 0 &&
    selection.itemIds.length === 0 &&
    (selection.youtubeChannelIds?.length ?? 0) === 0
  );
}

/** Id of the stand-in Library item for a "just this message" channel (never stored). */
export function messageChannelItemId(youtubeId: string): string {
  return `message:${youtubeId}`;
}

/** Channel items the selection covers: picked channels plus every channel in a picked collection. */
export function channelsInSelection(selection: ContextSelection, items: ReferenceItemRecord[]): ReferenceItemRecord[] {
  const collections = new Set(selection.collectionIds);
  const picked = new Set(selection.itemIds);
  return items.filter(
    (item) =>
      item.kind === "channel" &&
      item.youtubeId != null &&
      (picked.has(item.id) || item.collectionIds.some((id) => collections.has(id))),
  );
}

function tokens(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((token) => token.length >= 3))];
}

/**
 * Ranks channels for one message: relevance of their recent titles to the prompt first, then the
 * strongest recent breakout, then how recently they uploaded. Returns at most `cap` YouTube ids.
 */
export function rankContextChannels(input: {
  query: string;
  channelYoutubeIds: string[];
  videos: PublicYoutubeMetadata[];
  now?: Date;
  cap?: number;
}): string[] {
  const now = input.now ?? new Date();
  const cap = Math.min(input.cap ?? CONTEXT_CHANNEL_CAP, CONTEXT_CHANNEL_CAP);
  const ids = [...new Set(input.channelYoutubeIds)];
  if (ids.length <= cap) return ids;
  const want = tokens(input.query);
  const byChannel = new Map<string, PublicYoutubeMetadata[]>();
  for (const video of input.videos) {
    if (!video.channelYoutubeId) continue;
    const list = byChannel.get(video.channelYoutubeId) ?? [];
    list.push(video);
    byChannel.set(video.channelYoutubeId, list);
  }
  const scored = ids.map((id, order) => {
    const videos = byChannel.get(id) ?? [];
    const hay = new Set(tokens(videos.map((video) => `${video.title ?? ""} ${video.channelTitle ?? ""}`).join(" ")));
    const relevance = want.filter((token) => hay.has(token)).length;
    const baselines = channelBaselines(videos, now);
    let breakout = 0;
    let latest = 0;
    for (const video of videos) {
      const at = video.publishedAt?.getTime() ?? 0;
      latest = Math.max(latest, at);
      if (now.getTime() - at > RECENT_BREAKOUT_DAYS * DAY) continue;
      breakout = Math.max(breakout, readingFor(video, baselines, now)?.value ?? 0);
    }
    return { id, relevance, breakout, latest, order };
  });
  scored.sort(
    (a, b) => b.relevance - a.relevance || b.breakout - a.breakout || b.latest - a.latest || a.order - b.order,
  );
  return scored.slice(0, cap).map((row) => row.id);
}

export type ContextPack = {
  channels: Array<{ youtubeId: string; title: string | null; own: boolean; profile: PublicChannelProfile | null }>;
  hits: RetrievedLibraryHit[];
  claims: IntelligenceClaim[];
  /** Model-facing text for surfaces that take a brief (Channel Doctor, Tools). Empty when nothing was picked. */
  brief: string;
};

function profileParagraph(channel: ContextPack["channels"][number]): string {
  const p = channel.profile;
  const name = `${channel.title ?? p?.title ?? "A channel"}${channel.own ? " (the creator's own channel)" : ""}`;
  if (!p) return `${name}: no public uploads cached yet.`;
  const parts = [
    `${p.rhythm.uploadsPerWeek} uploads a week`,
    `${p.formats.long} long-form / ${p.formats.shorts} Shorts`,
    p.medianViews.long != null ? `long-form median ${Math.round(p.medianViews.long).toLocaleString("en-US")} views` : null,
    p.medianViews.short != null ? `Shorts median ${Math.round(p.medianViews.short).toLocaleString("en-US")} views` : null,
    p.topTitles[0] ? `top title “${p.topTitles[0].title}”` : null,
    p.breakouts[0] ? `breakout “${p.breakouts[0].title}” (${p.breakouts[0].label})` : null,
  ].filter(Boolean);
  return `${name}: ${parts.join("; ")}.`;
}

/**
 * Trims a chip selection to the per-message budget and turns it into claims and a brief.
 * Pure: the caller loads the Library snapshot and the cached uploads.
 */
export function buildContextPack(input: {
  query: string;
  selection: ContextSelection;
  items: ReferenceItemRecord[];
  publicByYoutubeId: Record<string, PublicYoutubeMetadata>;
  videos: PublicYoutubeMetadata[];
  myChannelsCollectionId: string | null;
  now?: Date;
}): ContextPack {
  const now = input.now ?? new Date();
  const channelItems = channelsInSelection(input.selection, input.items);
  // Pinned videos and notes ride along as picks; thumbnails are style references, not context.
  const collections = new Set(input.selection.collectionIds);
  const pickedOthers = input.items.filter(
    (item) =>
      (item.kind === "video" || item.kind === "note") &&
      (input.selection.itemIds.includes(item.id) || item.collectionIds.some((id) => collections.has(id))),
  );
  if (channelItems.length === 0 && pickedOthers.length === 0) return { channels: [], hits: [], claims: [], brief: "" };

  const chosen = rankContextChannels({
    query: input.query,
    channelYoutubeIds: channelItems.map((item) => item.youtubeId!),
    videos: input.videos,
    now,
  });
  const chosenSet = new Set(chosen);
  const chosenItems = chosen.map((id) => channelItems.find((item) => item.youtubeId === id)!);
  const videos = input.videos.filter((video) => video.channelYoutubeId && chosenSet.has(video.channelYoutubeId));
  const evidence = (query: string) =>
    searchCollectionEvidence({
      query,
      items: [...chosenItems, ...pickedOthers],
      discovered: videos,
      publicByYoutubeId: input.publicByYoutubeId,
      cap: CONTEXT_VIDEO_CAP,
    });
  // Nothing matches the prompt's words: fall back to picks first, then the newest uploads.
  const matched = evidence(input.query);
  const hits = matched.length > 0 ? matched : evidence("");
  const channels = chosenItems.map((item) => {
    const id = item.youtubeId!;
    const pub = input.publicByYoutubeId[id];
    const profile = buildPublicChannelProfile({
      channel: { youtubeId: id, title: pub?.title ?? item.title, handle: pub?.handle ?? null, subscriberCount: pub?.subscriberCount ?? null },
      videos: videos.filter((video) => video.channelYoutubeId === id),
      now,
    });
    return {
      youtubeId: id,
      title: item.title ?? pub?.title ?? null,
      own: input.myChannelsCollectionId != null && item.collectionIds.includes(input.myChannelsCollectionId),
      profile,
    };
  });
  const channelClaims: IntelligenceClaim[] = channels.map((channel) => ({
    id: `context-channel:${channel.youtubeId}`,
    kind: "observation",
    scope: "reference",
    topic: "content",
    text: `Context channel (public data only). ${profileParagraph(channel)}`,
    provenance: { sourceType: "teal_reference", sourceId: channel.youtubeId },
    freshness: "historical_research",
    evidence: [`yt=${channel.youtubeId}`, "source=context_chip"],
  }));
  assertReferenceClaims(channelClaims);
  const claims = [...channelClaims, ...retrievedHitsToClaims(hits)];
  const brief = [
    `CONTEXT the creator picked (public YouTube data only; ${channels.length} channel${channels.length === 1 ? "" : "s"}, ${hits.length} videos):`,
    ...channels.map((channel) => `- ${profileParagraph(channel)}`),
    hits.length > 0 ? "Relevant videos:" : null,
    ...hits.map(
      (hit) =>
        `- "${hit.title}"${hit.channelTitle ? ` · ${hit.channelTitle}` : ""}${hit.viewCount != null ? ` · ${hit.viewCount.toLocaleString("en-US")} views` : ""}`,
    ),
    "Other channels are for inspiration: borrow the curiosity, never copy a title. No CTR or retention is known for any of them.",
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
  return { channels, hits, claims, brief };
}

/** Keeps every non-channel item and only the top CONTEXT_CHANNEL_CAP channels for this prompt. */
export function trimItemsToChannelBudget(input: {
  query: string;
  items: ReferenceItemRecord[];
  videos: PublicYoutubeMetadata[];
  now?: Date;
}): ReferenceItemRecord[] {
  const channelIds = input.items
    .filter((item) => item.kind === "channel" && item.youtubeId)
    .map((item) => item.youtubeId!);
  const keep = new Set(rankContextChannels({ query: input.query, channelYoutubeIds: channelIds, videos: input.videos, now: input.now }));
  return input.items.filter((item) => item.kind !== "channel" || (item.youtubeId != null && keep.has(item.youtubeId)));
}
