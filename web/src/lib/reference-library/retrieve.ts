import { tokenizeTopic } from "../videos/related-from-catalog.ts";
import { OwnedReferenceBoundaryError } from "./errors.ts";
import { canonicalWatchUrl } from "./parse-youtube.ts";
import {
  LIBRARY_ATTACH_CAP,
  LIBRARY_RETRIEVE_CAP,
  REFERENCE_EVIDENCE_CLASS,
  type LibrarySnapshot,
  type PublicYoutubeMetadata,
  type ReferenceItemRecord,
  type RetrievedLibraryHit,
} from "./types.ts";

const STOP = new Set(["collection", "library", "video", "videos", "channel", "channels", "youtube"]);

export function retrieveCap(requested?: number): number {
  if (requested == null || !Number.isFinite(requested)) return LIBRARY_RETRIEVE_CAP;
  return Math.max(1, Math.min(LIBRARY_RETRIEVE_CAP, Math.floor(requested)));
}

export function attachCap(requested?: number): number {
  if (requested == null || !Number.isFinite(requested)) return LIBRARY_ATTACH_CAP;
  return Math.max(1, Math.min(LIBRARY_ATTACH_CAP, Math.floor(requested)));
}

export function refuseLibraryPromptDump(input: {
  hits: unknown[];
  availableCount: number;
  cap?: number;
}): void {
  const cap = retrieveCap(input.cap);
  if (input.hits.length > cap) {
    throw new OwnedReferenceBoundaryError(
      `Library retrieve must return a subset (cap ${cap}), not ${input.hits.length} hits.`,
    );
  }
  if (input.availableCount > cap && input.hits.length >= input.availableCount) {
    throw new OwnedReferenceBoundaryError(
      "Library retrieve must not dump the whole collection into one payload.",
    );
  }
}

function tokensFromQuery(query: string): string[] {
  return tokenizeTopic(query).filter((token) => !STOP.has(token));
}

function scoreHay(tokens: string[], hay: string): number {
  if (tokens.length === 0) return 0;
  const lower = hay.toLowerCase();
  let hits = 0;
  for (const token of tokens) {
    if (lower.includes(token)) hits += 1;
  }
  return hits;
}

function itemHit(
  item: ReferenceItemRecord,
  pub: PublicYoutubeMetadata | undefined,
): RetrievedLibraryHit {
  const title = item.title || pub?.title || item.url || item.kind;
  const source =
    item.kind === "video" || item.kind === "thumbnail"
      ? "pin"
      : item.kind === "channel"
        ? "tracked_channel"
        : "note";
  return {
    itemId: item.id,
    youtubeId: item.youtubeId,
    kind: item.kind,
    title,
    notes: item.notes,
    channelTitle: pub?.channelTitle ?? null,
    url: item.url,
    thumbUrl: pub?.thumbUrl ?? null,
    publishedAt: pub?.publishedAt ?? null,
    durationS: pub?.durationS ?? null,
    viewCount: pub?.viewCount ?? null,
    source,
    evidenceClass: REFERENCE_EVIDENCE_CLASS,
  };
}

function discoveredHit(pub: PublicYoutubeMetadata): RetrievedLibraryHit {
  return {
    itemId: null,
    youtubeId: pub.youtubeId,
    kind: "discovered_video",
    title: pub.title || pub.youtubeId,
    notes: null,
    channelTitle: pub.channelTitle ?? null,
    url: canonicalWatchUrl(pub.youtubeId),
    thumbUrl: pub.thumbUrl,
    publishedAt: pub.publishedAt,
    durationS: pub.durationS,
    viewCount: pub.viewCount,
    source: "discovered",
    evidenceClass: REFERENCE_EVIDENCE_CLASS,
  };
}

function hayForItem(item: ReferenceItemRecord, pub: PublicYoutubeMetadata | undefined): string {
  return [
    item.title,
    item.notes,
    item.kind,
    item.url,
    ...(item.styleLabels ?? []),
    pub?.title,
    pub?.channelTitle,
    pub?.description,
  ]
    .filter(Boolean)
    .join("\n");
}

export function collectionItems(
  snapshot: LibrarySnapshot,
  collectionId: string,
): ReferenceItemRecord[] {
  return snapshot.items.filter((item) => item.collectionIds.includes(collectionId));
}

export function trackedChannelYoutubeIds(items: ReferenceItemRecord[]): string[] {
  return [
    ...new Set(
      items
        .filter((item) => item.kind === "channel" && item.youtubeId)
        .map((item) => item.youtubeId as string),
    ),
  ];
}

/**
 * Ranked subset for Ask Teal / engines. Never returns more than the retrieve cap.
 * Discovered public uploads are eligible; they are not user-owned rows.
 */
export function searchCollectionEvidence(input: {
  query: string;
  items: ReferenceItemRecord[];
  discovered: PublicYoutubeMetadata[];
  publicByYoutubeId: Record<string, PublicYoutubeMetadata>;
  cap?: number;
}): RetrievedLibraryHit[] {
  const cap = retrieveCap(input.cap);
  const tokens = tokensFromQuery(input.query);
  const ownedHits = input.items.map((item) => {
    const pub = item.youtubeId ? input.publicByYoutubeId[item.youtubeId] : undefined;
    return {
      hit: itemHit(item, pub),
      score: tokens.length === 0 ? 1 : scoreHay(tokens, hayForItem(item, pub)),
      recency: pub?.publishedAt?.getTime() ?? item.updatedAt.getTime(),
    };
  });
  const discoveredOwnedIds = new Set(
    input.items.map((item) => item.youtubeId).filter((id): id is string => Boolean(id)),
  );
  const discoveredHits = input.discovered
    .filter((pub) => pub.kind === "video" && pub.fresh && !discoveredOwnedIds.has(pub.youtubeId))
    .map((pub) => ({
      hit: discoveredHit(pub),
      score:
        tokens.length === 0
          ? 1
          : scoreHay(tokens, [pub.title, pub.channelTitle, pub.description].filter(Boolean).join("\n")),
      recency: pub.publishedAt?.getTime() ?? 0,
    }));

  const ranked = [...ownedHits, ...discoveredHits]
    .filter((row) => row.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.hit.source !== b.hit.source) {
        const order = { pin: 0, tracked_channel: 1, note: 2, discovered: 3 };
        return order[a.hit.source] - order[b.hit.source];
      }
      return b.recency - a.recency;
    });

  const hits = ranked.slice(0, cap).map((row) => row.hit);
  refuseLibraryPromptDump({
    hits,
    availableCount: ownedHits.length + discoveredHits.length,
    cap,
  });
  return hits;
}

export function getCollectionVideosEvidence(input: {
  items: ReferenceItemRecord[];
  discovered: PublicYoutubeMetadata[];
  publicByYoutubeId: Record<string, PublicYoutubeMetadata>;
  cap?: number;
}): RetrievedLibraryHit[] {
  const cap = retrieveCap(input.cap);
  const pins = input.items
    .filter((item) => item.kind === "video" || item.kind === "thumbnail")
    .map((item) => itemHit(item, item.youtubeId ? input.publicByYoutubeId[item.youtubeId] : undefined));
  const pinIds = new Set(pins.map((hit) => hit.youtubeId).filter((id): id is string => Boolean(id)));
  const discovered = input.discovered
    .filter((pub) => pub.kind === "video" && pub.fresh && !pinIds.has(pub.youtubeId))
    .map(discoveredHit)
    .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
  const combined = [...pins, ...discovered];
  const hits = combined.slice(0, cap);
  refuseLibraryPromptDump({ hits, availableCount: combined.length, cap });
  return hits;
}

export function expandAttachSelection(input: {
  itemIds: string[];
  collectionIds: string[];
  items: ReferenceItemRecord[];
  cap?: number;
}): string[] {
  const cap = attachCap(input.cap);
  const wanted = new Set(input.itemIds.filter(Boolean));
  const collections = new Set(input.collectionIds.filter(Boolean));
  const selected: string[] = [];
  for (const item of input.items) {
    const inCollection = item.collectionIds.some((id) => collections.has(id));
    if (!wanted.has(item.id) && !inCollection) continue;
    if (item.kind === "thumbnail") continue;
    if (selected.includes(item.id)) continue;
    selected.push(item.id);
    if (selected.length >= cap) break;
  }
  return selected;
}

/** Friendly fallback when no LLM is available. Creator-facing: no guardrail copy. */
export function formatLibraryAskAnswer(input: {
  collectionName: string;
  query: string;
  retrieved: RetrievedLibraryHit[];
  availableCount: number;
}): string {
  if (input.retrieved.length === 0) {
    return input.query.trim()
      ? `Nothing in **${input.collectionName}** matches that yet.`
      : `**${input.collectionName}** is still filling up. Track a channel and its videos show up here soon.`;
  }
  const lines = input.retrieved.map(
    (hit) => `- **${hit.title}**${hit.channelTitle ? ` · ${hit.channelTitle}` : ""}${hit.notes ? ` — ${hit.notes}` : ""}`,
  );
  return [`Here's what stands out in **${input.collectionName}**:`, "", ...lines].join("\n");
}
