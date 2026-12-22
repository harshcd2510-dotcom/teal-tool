export const REFERENCE_ITEM_KINDS = ["channel", "video", "thumbnail", "note"] as const;
export type ReferenceItemKind = (typeof REFERENCE_ITEM_KINDS)[number];

export const YOUTUBE_CACHE_KINDS = ["channel", "video"] as const;
export type YoutubeCacheKind = (typeof YOUTUBE_CACHE_KINDS)[number];

/** "Like its …" aspects a Library item can steer in a Produce. No Script/Hook: external transcripts are not available. */
export const LIBRARY_ASPECTS = ["thumbnail", "title", "format"] as const;
export type LibraryAspect = (typeof LIBRARY_ASPECTS)[number];

export const REFERENCE_ATTACHMENT_ROLES = ["inspiration", "style", "research"] as const;
export type ReferenceAttachmentRole = (typeof REFERENCE_ATTACHMENT_ROLES)[number];

/** Hard marker. Library rows are never owned Channel Brain evidence. */
export const REFERENCE_EVIDENCE_CLASS = "reference" as const;
export type ReferenceEvidenceClass = typeof REFERENCE_EVIDENCE_CLASS;

/** There is no conceptual persistence cap. Per-request retrieve/attach caps are not a library size limit. */
export const LIBRARY_PERSISTENCE_CAP: null = null;

/** Per-Ask / per-engine retrieve subset. Not a persistence cap (see RL13 / RL20). */
export const LIBRARY_RETRIEVE_CAP = 12;

/** Per-Produce attach of user-owned Library items. Not a persistence cap. */
export const LIBRARY_ATTACH_CAP = 8;

/** The pinned collection for the creator's own channels (spec 2026-10-04 §2). */
export const MY_CHANNELS_ROLE = "my_channels" as const;
export const MY_CHANNELS_NAME = "My channels";
export const MY_CHANNELS_CAP = 5;
export const MY_CHANNELS_EXPLAINER = "Add only channels you run. Teal uses these to tailor ideas to you.";

/** Channels one creator can track across all collections. */
export const LIBRARY_CHANNEL_CAP = 300;

/** New channels one creator can add per Pacific day; re-adding a tracked channel is free. */
export const LIBRARY_DAILY_CHANNEL_ADDS = 30;

/** Newest public uploads to hydrate per tracked channel per ingest run. One playlist page. */
export const LIBRARY_INGEST_PAGE_SIZE = 50;

/** Upload pages pulled the first time a channel is discovered. */
export const LIBRARY_FIRST_TRACK_PAGES = 4;

export const YOUTUBE_PUBLIC_CACHE_MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const OWNED_CHANNEL_TABLES = [
  "channels",
  "youtube_videos",
  "reach_daily",
  "retention_points",
  "lessons",
  "brain_profile",
  "caption_cues",
] as const;

export type OwnedChannelTable = (typeof OWNED_CHANNEL_TABLES)[number];

export type ReferenceCollectionRecord = {
  id: string;
  userId: string;
  name: string;
  /** "my_channels" for the pinned My channels collection; null for topic collections. */
  role: typeof MY_CHANNELS_ROLE | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ReferenceItemRecord = {
  id: string;
  userId: string;
  kind: ReferenceItemKind;
  url: string | null;
  youtubeId: string | null;
  canonicalKey: string | null;
  title: string | null;
  notes: string | null;
  styleLabels: string[];
  selected: boolean;
  collectionIds: string[];
  evidenceClass: ReferenceEvidenceClass;
  createdAt: Date;
  updatedAt: Date;
};

export type PublicYoutubeMetadata = {
  youtubeId: string;
  kind: YoutubeCacheKind;
  title: string | null;
  description: string | null;
  thumbUrl: string | null;
  channelTitle: string | null;
  channelYoutubeId: string | null;
  publishedAt: Date | null;
  durationS: number | null;
  viewCount: number | null;
  fetchedAt: Date;
  expiresAt: Date;
  fresh: boolean;
  subscriberCount?: number | null;
  videoCount?: number | null;
  handle?: string | null;
  /** Vision description of the thumbnail's look (derived, expires with the row). */
  styleNote?: string | null;
  /** A vision model already tried this thumbnail and returned nothing (until the row refreshes). */
  styleNoteTried?: boolean;
};

export type ChannelSearchResult = {
  youtubeId: string;
  title: string;
  handle: string | null;
  thumbUrl: string | null;
  subscriberCount: number | null;
};

export type YoutubePublicSnapshot = {
  youtubeId: string;
  kind: YoutubeCacheKind;
  title?: string | null;
  description?: string | null;
  thumbUrl?: string | null;
  channelTitle?: string | null;
  channelYoutubeId?: string | null;
  publishedAt?: Date | null;
  durationS?: number | null;
  viewCount?: number | null;
  snippetJson?: Record<string, unknown> | null;
  statisticsJson?: Record<string, unknown> | null;
};

export type YoutubePublicFetcher = (input: {
  kind: YoutubeCacheKind;
  youtubeId: string | null;
  handle?: string | null;
}) => Promise<YoutubePublicSnapshot | null>;

export type ChannelUploadsPage = {
  uploadsPlaylistId: string | null;
  videos: YoutubePublicSnapshot[];
};

export type ChannelUploadsFetcher = (input: {
  channelYoutubeId: string;
  uploadsPlaylistId?: string | null;
  pages?: number;
}) => Promise<ChannelUploadsPage | null>;

export type LibraryPublicDataClient = {
  fetchPublic: YoutubePublicFetcher;
  listUploads: ChannelUploadsFetcher;
  fetchChannelsByHandles?: (handles: string[]) => Promise<YoutubePublicSnapshot[]>;
  fetchChannelsByIds?: (ids: string[]) => Promise<YoutubePublicSnapshot[]>;
};

export type RetrievedLibraryHit = {
  itemId: string | null;
  youtubeId: string | null;
  kind: ReferenceItemKind | "discovered_video";
  title: string;
  notes: string | null;
  channelTitle: string | null;
  url: string | null;
  thumbUrl: string | null;
  publishedAt: Date | null;
  durationS: number | null;
  viewCount: number | null;
  source: "pin" | "tracked_channel" | "note" | "discovered";
  evidenceClass: ReferenceEvidenceClass;
};

export type LibraryAskResult = {
  answer: string;
  retrieved: RetrievedLibraryHit[];
  collectionName: string;
  availableCount: number;
  usedRetrieveCap: number;
};

export type VideoReferenceAttachment = {
  id: string;
  videoId: string;
  itemId: string;
  role: ReferenceAttachmentRole;
  createdAt: Date;
  evidenceClass: ReferenceEvidenceClass;
};

export type LibraryListQuery = {
  q?: string;
  collectionId?: string;
  kind?: ReferenceItemKind;
};

export type LibrarySnapshot = {
  collections: ReferenceCollectionRecord[];
  items: ReferenceItemRecord[];
  publicByYoutubeId: Record<string, PublicYoutubeMetadata>;
};

export type SaveReferenceInput = {
  kind: ReferenceItemKind;
  url?: string | null;
  notes?: string | null;
  title?: string | null;
  styleLabels?: string[] | string | null;
  collectionId?: string | null;
  selected?: boolean;
};

export type UpdateReferenceInput = {
  notes?: string | null;
  title?: string | null;
  styleLabels?: string[] | string | null;
  selected?: boolean;
  url?: string | null;
};
