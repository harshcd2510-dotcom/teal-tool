import { relations, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { AdapterAccountType } from "next-auth/adapters";

export const users = pgTable("user", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("emailVerified", { mode: "date" }),
  image: text("image"),
  plan: text("plan"),
  /** Always include a best thumbnail in the Home package; null until the creator is asked. */
  alwaysBestThumb: boolean("always_best_thumb"),
});

export const accounts = pgTable(
  "account",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => [
    primaryKey({ columns: [account.provider, account.providerAccountId] }),
    index("account_user_idx").on(account.userId),
  ],
);

export const sessions = pgTable(
  "session",
  {
    sessionToken: text("sessionToken").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const verificationTokens = pgTable(
  "verificationToken",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (vt) => [primaryKey({ columns: [vt.identifier, vt.token] })],
);

export const identityKind = pgEnum("identity_kind", [
  "front",
  "three_quarter",
  "smile",
]);
export const identityCard = pgEnum("identity_card", [
  "creator",
  "channel",
  "creative_thumb",
  "creative_script",
  "creative_voice",
]);
export const identityProvenance = pgEnum("identity_provenance", [
  "creator_set",
  "youtube_derived",
  "teal_derived",
]);
export const identityOverrideMode = pgEnum("identity_override_mode", [
  "inherit",
  "force_off",
  "force_on",
]);
export const videoKind = pgEnum("video_kind", ["next", "rescue", "partial_tool"]);
export const videoStatus = pgEnum("video_status", [
  "producing",
  "cut_ready",
  "filming",
  "published",
  "learning",
]);
export const sourceTool = pgEnum("source_tool", ["thumbs", "script", "broll"]);
export const packageSlot = pgEnum("package_slot", ["a", "b", "c"]);
export const packageJob = pgEnum("package_job", ["browse", "search", "returning"]);
export const brollKind = pgEnum("broll_kind", ["film", "generate"]);
export const brollStatus = pgEnum("broll_status", ["idle", "ready", "failed"]);
export const interventionStage = pgEnum("intervention_stage", [
  "recommended",
  "chose",
  "changed",
  "published",
  "metrics",
  "lesson",
]);
export const interventionBlock = pgEnum("intervention_block", [
  "package",
  "title",
  "thumb",
  "hook",
  "section",
  "broll",
  "publish",
  "research",
  "edit",
  "kit",
]);
export const interventionActor = pgEnum("intervention_actor", [
  "system",
  "user",
  "ask",
]);
export const lessonKind = pgEnum("lesson_kind", [
  "packaging",
  "content",
  "structure",
]);
export const lessonConfidence = pgEnum("lesson_confidence", [
  "low",
  "medium",
  "high",
]);
export const catalogKind = pgEnum("catalog_kind", [
  "regular",
  "short",
  "livestream",
  "replay",
  "scheduled",
]);
export const videoVisibility = pgEnum("video_visibility", [
  "public",
  "unlisted",
  "private",
]);
export const feedbackKind = pgEnum("feedback_kind", ["bug", "wrong_pack", "idea"]);
export const filmCopyMode = pgEnum("film_copy_mode", ["talking", "script", "both"]);
export const referenceItemKind = pgEnum("reference_item_kind", [
  "channel",
  "video",
  "thumbnail",
  "note",
]);
export const youtubeCacheKind = pgEnum("youtube_cache_kind", ["channel", "video"]);
export const referenceAttachmentRole = pgEnum("reference_attachment_role", [
  "inspiration",
  "style",
  "research",
]);
export const voiceSource = pgEnum("voice_source", ["identity", "project_context"]);
export const voiceFormat = pgEnum("voice_format", ["srt", "vtt", "text"]);
export const voiceProfileStatus = pgEnum("voice_profile_status", ["building", "ready", "failed"]);
export const voiceClaimKey = pgEnum("voice_claim_key", [
  "vocabulary",
  "cadence",
  "hook",
  "rhythm",
  "structure",
  "storytelling",
  "sample",
]);
export const tealChoiceEventType = pgEnum("teal_choice_event_type", [
  "artifact_generated",
  "option_shown",
  "option_selected",
  "option_rejected",
  "artifact_edited",
  "recommendation_shown",
  "recommendation_accepted",
  "recommendation_rejected",
  "producer_mutation_applied",
  "producer_mutation_undone",
  "reference_attached",
  "package_used",
]);

export const channels = pgTable(
  "channels",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    youtubeChannelId: text("youtube_channel_id").notNull(),
    title: text("title").notNull(),
    customUrl: text("custom_url"),
    uploadsPlaylistId: text("uploads_playlist_id"),
    oauthScopes: text("oauth_scopes").array().notNull().default([]),
    reportingJobBasicId: text("reporting_job_basic_id"),
    reportingJobCombinedId: text("reporting_job_combined_id"),
    brainReadyAt: timestamp("brain_ready_at", { withTimezone: true }),
    reachReadyAt: timestamp("reach_ready_at", { withTimezone: true }),
    captionsReadyAt: timestamp("captions_ready_at", { withTimezone: true }),
    learnFromNonPublic: boolean("learn_from_non_public").notNull().default(false),
    /** @deprecated moved to creator_settings (0027); dropped in a later migration. */
    useFaceOnThumbs: boolean("use_face_on_thumbs").notNull().default(true),
    /** @deprecated moved to creator_settings (0027); dropped in a later migration. */
    suggestBroll: boolean("suggest_broll").notNull().default(true),
    autoGenerateBroll: boolean("auto_generate_broll").notNull().default(false),
    /** @deprecated moved to creator_settings (0027); dropped in a later migration. */
    filmCopyMode: filmCopyMode("film_copy_mode").notNull().default("script"),
    /** @deprecated moved to creator_settings (0027); dropped in a later migration. */
    includePublishSources: boolean("include_publish_sources").notNull().default(true),
    /** @deprecated moved to creator_settings (0027); dropped in a later migration. */
    extraSeoTags: boolean("extra_seo_tags").notNull().default(false),
    /** First time Google refused the stored grant (invalid_grant); cleared when access returns. */
    googleAccessLostAt: timestamp("google_access_lost_at", { withTimezone: true }),
    /** YouTube API data deleted 28 days after access was lost, within 30 of revocation (YouTube API policy III.E.4). */
    youtubeDataPurgedAt: timestamp("youtube_data_purged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("channels_user_idx").on(t.userId),
    uniqueIndex("channels_youtube_idx").on(t.youtubeChannelId),
  ],
);

export const youtubeVideos = pgTable(
  "youtube_videos",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    youtubeVideoId: text("youtube_video_id").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    thumbUrl: text("thumb_url"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    durationS: integer("duration_s"),
    privacyStatus: text("privacy_status"),
    visibility: videoVisibility("visibility").notNull().default("public"),
    catalogKind: catalogKind("catalog_kind").notNull().default("regular"),
    liveBroadcastContent: text("live_broadcast_content"),
    liveStartedAt: timestamp("live_started_at", { withTimezone: true }),
    liveEndedAt: timestamp("live_ended_at", { withTimezone: true }),
    hasFaceThumb: boolean("has_face_thumb"),
    viewCount: integer("view_count"),
    avgViewPercentage: real("avg_view_percentage"),
    avgViewDurationS: real("avg_view_duration_s"),
    subsGained: integer("subs_gained"),
    estimatedMinutes: real("estimated_minutes"),
    metadataFetchedAt: timestamp("metadata_fetched_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("youtube_videos_channel_yt_idx").on(t.channelId, t.youtubeVideoId),
    index("youtube_videos_published_idx").on(t.channelId, t.publishedAt),
    index("youtube_videos_visibility_idx").on(t.channelId, t.visibility),
  ],
);

export const reachDaily = pgTable(
  "reach_daily",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    youtubeVideoId: text("youtube_video_id").notNull(),
    date: date("date").notNull(),
    impressions: integer("impressions").notNull().default(0),
    impressionsCtr: real("impressions_ctr"),
    trafficSourceType: text("traffic_source_type").notNull().default("combined"),
    trafficSourceDetail: text("traffic_source_detail").notNull().default(""),
  },
  (t) => [
    uniqueIndex("reach_daily_unique_idx").on(
      t.channelId,
      t.youtubeVideoId,
      t.date,
      t.trafficSourceType,
      t.trafficSourceDetail,
    ),
    index("reach_daily_video_idx").on(t.channelId, t.youtubeVideoId),
  ],
);

export const retentionPoints = pgTable(
  "retention_points",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    youtubeVideoId: text("youtube_video_id").notNull(),
    elapsedRatio: real("elapsed_ratio").notNull(),
    audienceWatchRatio: real("audience_watch_ratio"),
    relativeRetention: real("relative_retention"),
  },
  (t) => [
    uniqueIndex("retention_points_unique_idx").on(
      t.channelId,
      t.youtubeVideoId,
      t.elapsedRatio,
    ),
  ],
);

export const captionCues = pgTable(
  "caption_cues",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    youtubeVideoId: text("youtube_video_id").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    text: text("text").notNull(),
  },
  (t) => [
    index("caption_cues_video_idx").on(t.youtubeVideoId, t.startMs),
    index("caption_cues_channel_idx").on(t.channelId),
  ],
);

export const identityRefs = pgTable(
  "identity_refs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    r2Key: text("r2_key").notNull(),
    kind: identityKind("kind").notNull(),
    consentAt: timestamp("consent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("identity_refs_user_kind_idx").on(t.userId, t.kind)],
);

/** User-scoped Identity ON/OFF. Not channel-scoped. Independent of Memory. */
export const identitySettings = pgTable("identity_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  globalOn: boolean("global_on").notNull().default(true),
  creatorOn: boolean("creator_on").notNull().default(true),
  channelOn: boolean("channel_on").notNull().default(true),
  thumbOn: boolean("thumb_on").notNull().default(true),
  scriptOn: boolean("script_on").notNull().default(true),
  voiceOn: boolean("voice_on").notNull().default(true),
  /** Face card approval ("Looks like me"), tied to the photo set it was given for (`faceSetId`). */
  faceApprovedSet: text("face_approved_set"),
  faceApprovedAt: timestamp("face_approved_at", { withTimezone: true }),
  /** Latest "Try my face" run: { set, keys, at, free }. */
  faceTest: jsonb("face_test"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Structured Channel / Creative (and optional Creator) fields. Provenance-aware and lockable. */
export const identityFields = pgTable(
  "identity_fields",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    card: identityCard("card").notNull(),
    key: text("key").notNull(),
    valueJson: jsonb("value_json").notNull(),
    provenance: identityProvenance("provenance").notNull(),
    locked: boolean("locked").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("identity_fields_user_card_key_idx").on(t.userId, t.card, t.key),
    index("identity_fields_user_idx").on(t.userId, t.card),
  ],
);

/** Creator-uploaded captions. Not YouTube API Data. Never fill from scrape. */
export const voiceTranscripts = pgTable(
  "voice_transcripts",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id").references(() => channels.id, { onDelete: "cascade" }),
    videoId: text("video_id").references(() => videos.id, { onDelete: "cascade" }),
    source: voiceSource("source").notNull(),
    format: voiceFormat("format").notNull(),
    filename: text("filename").notNull(),
    contentSha256: text("content_sha256").notNull(),
    r2Key: text("r2_key"),
    cueCount: integer("cue_count").notNull(),
    durationMs: integer("duration_ms").notNull(),
    normalizedText: text("normalized_text").notNull(),
    cuesJson: jsonb("cues_json").notNull().$type<Array<{ startMs: number; endMs: number; text: string }>>(),
    parseVersion: integer("parse_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("voice_transcripts_user_source_idx").on(t.userId, t.source, t.createdAt),
    index("voice_transcripts_video_idx").on(t.videoId),
    uniqueIndex("voice_transcripts_identity_hash_idx")
      .on(t.userId, t.contentSha256)
      .where(sql`${t.source} = 'identity'`),
    uniqueIndex("voice_transcripts_video_hash_idx")
      .on(t.videoId, t.contentSha256)
      .where(sql`${t.source} = 'project_context'`),
  ],
);

export const voiceClaims = pgTable(
  "voice_claims",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id").references(() => channels.id, { onDelete: "cascade" }),
    videoId: text("video_id").references(() => videos.id, { onDelete: "cascade" }),
    transcriptId: text("transcript_id")
      .notNull()
      .references(() => voiceTranscripts.id, { onDelete: "cascade" }),
    claimKey: voiceClaimKey("claim_key").notNull(),
    text: text("text").notNull(),
    evidenceJson: jsonb("evidence_json").notNull().$type<string[]>().default([]),
    parseVersion: integer("parse_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("voice_claims_transcript_key_idx").on(t.transcriptId, t.claimKey),
    index("voice_claims_user_idx").on(t.userId, t.claimKey),
  ],
);

/**
 * The creator's writing voice, built from their Identity voice evidence (captions and pasted
 * scripts). One row per creator. Creator edits lock a key so a rebuild never overwrites it.
 */
export const voiceProfiles = pgTable("voice_profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  status: voiceProfileStatus("status").notNull().default("building"),
  profileJson: jsonb("profile_json").$type<Record<string, unknown>>(),
  /** Which evidence the profile was built from; a different key means it is out of date. */
  sourceKey: text("source_key").notNull().default(""),
  lockedKeys: jsonb("locked_keys").$type<string[]>().notNull().default([]),
  hiddenExcerpts: jsonb("hidden_excerpts").$type<string[]>().notNull().default([]),
  error: text("error"),
  buildStartedAt: timestamp("build_started_at", { withTimezone: true }),
  builtAt: timestamp("built_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const videos = pgTable(
  "videos",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id").references(() => channels.id, { onDelete: "cascade" }),
    kind: videoKind("kind").notNull().default("next"),
    status: videoStatus("status").notNull().default("cut_ready"),
    topicInput: text("topic_input").notNull(),
    notes: text("notes"),
    sourceUrl: text("source_url"),
    generationTier: text("generation_tier").notNull().default("instant"),
    channelMemoryOn: boolean("channel_memory_on").notNull().default(true),
    targetLengthKey: text("target_length_key").notNull().default("auto"),
    targetWordCount: integer("target_word_count"),
    contractJson: jsonb("contract_json"),
    researchJson: jsonb("research_json"),
    editPlanJson: jsonb("edit_plan_json"),
    kitJson: jsonb("kit_json"),
    contextJson: jsonb("context_json"),
    librarySelectionJson: jsonb("library_selection_json"),
    produceProgressJson: jsonb("produce_progress_json"),
    selectedPackageId: text("selected_package_id"),
    youtubeVideoId: text("youtube_video_id"),
    likenessApprovedAt: timestamp("likeness_approved_at", { withTimezone: true }),
    sourceTool: sourceTool("source_tool"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("videos_channel_idx").on(t.channelId, t.createdAt),
    index("videos_user_idx").on(t.userId, t.createdAt),
    // One Rescue per channel + source upload: a double-click pays the model once.
    uniqueIndex("videos_rescue_source_uidx")
      .on(t.channelId, t.youtubeVideoId)
      .where(sql`${t.kind} = 'rescue'`),
  ],
);

/** Per-Video Identity inherit | force_off | force_on. New Videos inherit identity_settings. */
export const videoIdentityOverrides = pgTable("video_identity_overrides", {
  videoId: text("video_id")
    .primaryKey()
    .references(() => videos.id, { onDelete: "cascade" }),
  global: identityOverrideMode("global").notNull().default("inherit"),
  creator: identityOverrideMode("creator").notNull().default("inherit"),
  channel: identityOverrideMode("channel").notNull().default("inherit"),
  thumb: identityOverrideMode("thumb").notNull().default("inherit"),
  script: identityOverrideMode("script").notNull().default("inherit"),
  voice: identityOverrideMode("voice").notNull().default("inherit"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const packages = pgTable(
  "packages",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    videoId: text("video_id")
      .notNull()
      .references(() => videos.id, { onDelete: "cascade" }),
    slot: packageSlot("slot").notNull(),
    title: text("title").notNull(),
    thumbR2Key: text("thumb_r2_key"),
    thumbSpecJson: jsonb("thumb_spec_json"),
    job: packageJob("job").notNull(),
    why: text("why"),
    internalTag: text("internal_tag"),
    recommended: boolean("recommended").notNull().default(false),
    chosen: boolean("chosen").notNull().default(false),
  },
  (t) => [uniqueIndex("packages_video_slot_idx").on(t.videoId, t.slot)],
);

export const sections = pgTable(
  "sections",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    videoId: text("video_id")
      .notNull()
      .references(() => videos.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    startLabel: text("start_label").notNull(),
    estS: integer("est_s").notNull(),
    title: text("title").notNull(),
    talkingPoints: text("talking_points").notNull(),
    fullScript: text("full_script").notNull(),
    visualCue: text("visual_cue").notNull(),
    locked: boolean("locked").notNull().default(false),
  },
  (t) => [uniqueIndex("sections_video_idx_idx").on(t.videoId, t.idx)],
);

export const brollMoments = pgTable(
  "broll_moments",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    videoId: text("video_id")
      .notNull()
      .references(() => videos.id, { onDelete: "cascade" }),
    sectionId: text("section_id").references(() => sections.id, { onDelete: "set null" }),
    kind: brollKind("kind").notNull(),
    title: text("title").notNull(),
    prompt: text("prompt").notNull(),
    clipSpecJson: jsonb("clip_spec_json"),
    status: brollStatus("status").notNull().default("idle"),
    clipR2Key: text("clip_r2_key"),
    generationsUsed: integer("generations_used").notNull().default(0),
  },
  (t) => [index("broll_moments_video_idx").on(t.videoId)],
);

export const generationUsage = pgTable(
  "generation_usage",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    periodYyyyMm: text("period_yyyy_mm").notNull(),
    includedQuota: integer("included_quota").notNull(),
    used: integer("used").notNull().default(0),
    extraPacksPurchased: integer("extra_packs_purchased").notNull().default(0),
  },
  (t) => [uniqueIndex("generation_usage_period_idx").on(t.channelId, t.periodYyyyMm)],
);

export const interventions = pgTable(
  "interventions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    videoId: text("video_id")
      .notNull()
      .references(() => videos.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    stage: interventionStage("stage").notNull(),
    block: interventionBlock("block").notNull(),
    beforeJson: jsonb("before_json"),
    afterJson: jsonb("after_json"),
    actor: interventionActor("actor").notNull().default("system"),
  },
  (t) => [index("interventions_video_idx").on(t.videoId, t.at)],
);

export const tealChoiceEvents = pgTable(
  "teal_choice_events",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    schemaVersion: integer("schema_version").notNull().default(1),
    type: tealChoiceEventType("type").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    videoId: text("video_id").references(() => videos.id, { onDelete: "set null" }),
    artifactKind: text("artifact_kind"),
    artifactId: text("artifact_id"),
    optionId: text("option_id"),
    proposalEventId: text("proposal_event_id"),
    parentEventId: text("parent_event_id"),
    interventionId: text("intervention_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    provenanceJson: jsonb("provenance_json").notNull().default({}),
    payloadJson: jsonb("payload_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("teal_choice_events_idempotency_idx").on(t.channelId, t.idempotencyKey),
    index("teal_choice_events_channel_at_idx").on(t.channelId, t.occurredAt),
    index("teal_choice_events_video_at_idx").on(t.videoId, t.occurredAt),
    index("teal_choice_events_proposal_idx").on(t.proposalEventId),
    index("teal_choice_events_user_idx").on(t.userId),
  ],
);

export const lessons = pgTable(
  "lessons",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    videoId: text("video_id").references(() => videos.id, { onDelete: "set null" }),
    kind: lessonKind("kind").notNull(),
    belief: text("belief").notNull(),
    evidenceN: integer("evidence_n").notNull().default(0),
    confidence: lessonConfidence("confidence").notNull().default("low"),
    applied: boolean("applied").notNull().default(false),
    ctrDelta: numeric("ctr_delta"),
    holdDelta: numeric("hold_delta"),
    baselineWindow: text("baseline_window"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("lessons_channel_applied_idx").on(t.channelId, t.applied),
    index("lessons_video_idx").on(t.videoId),
  ],
);

export const brainProfiles = pgTable("brain_profile", {
  channelId: text("channel_id")
    .primaryKey()
    .references(() => channels.id, { onDelete: "cascade" }),
  packagingJson: jsonb("packaging_json").notNull().default({}),
  contentJson: jsonb("content_json").notNull().default({}),
  structureJson: jsonb("structure_json").notNull().default({}),
  creatorJson: jsonb("creator_json").notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const doctorThreads = pgTable(
  "doctor_threads",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Null: a chat from before YouTube was connected (Channel Doctor read the public profile). */
    channelId: text("channel_id").references(() => channels.id, { onDelete: "cascade" }),
    /** First question, trimmed; the creator can rename. Null until the first turn. */
    title: text("title"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("doctor_threads_user_channel_updated_idx").on(t.userId, t.channelId, t.updatedAt)],
);

export const doctorMessages = pgTable(
  "doctor_messages",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    threadId: text("thread_id")
      .notNull()
      .references(() => doctorThreads.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    body: text("body").notNull(),
    questionClass: text("question_class").notNull(),
    claimIds: jsonb("claim_ids").$type<string[]>().notNull().default([]),
    memoryOn: boolean("memory_on").notNull().default(true),
    /** Model Lab tag: which model wrote this reply (null on Auto / creator builds). */
    model: text("model"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("doctor_messages_thread_idx").on(t.threadId, t.createdAt)],
);

/** A saved tool run thread (Script, Packaging, Ideas, B-roll, Metadata) — one row per session in My Work. */
export const toolSessions = pgTable(
  "tool_sessions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id").references(() => channels.id, { onDelete: "set null" }),
    tool: text("tool").notNull(),
    title: text("title").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tool_sessions_user_updated_idx").on(t.userId, t.updatedAt),
    index("tool_sessions_user_tool_idx").on(t.userId, t.tool, t.updatedAt),
  ],
);

export const toolRuns = pgTable(
  "tool_runs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    sessionId: text("session_id")
      .notNull()
      .references(() => toolSessions.id, { onDelete: "cascade" }),
    topic: text("topic").notNull(),
    inputsJson: jsonb("inputs_json").notNull().default({}),
    outputJson: jsonb("output_json").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("tool_runs_session_idx").on(t.sessionId, t.createdAt)],
);

export const feedback = pgTable(
  "feedback",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id").references(() => channels.id, { onDelete: "set null" }),
    videoId: text("video_id").references(() => videos.id, { onDelete: "set null" }),
    kind: feedbackKind("kind").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("feedback_user_created_idx").on(t.userId, t.createdAt)],
);

export const referenceCollections = pgTable(
  "reference_collections",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** "my_channels" for the pinned My channels collection; null for topic collections. */
    role: text("role"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reference_collections_user_idx").on(t.userId, t.createdAt),
    uniqueIndex("reference_collections_user_role_idx").on(t.userId, t.role).where(sql`${t.role} IS NOT NULL`),
    uniqueIndex("reference_collections_user_name_idx").on(t.userId, t.name),
    uniqueIndex("reference_collections_user_name_lower_idx").on(t.userId, sql`lower(${t.name})`),
  ],
);

/** User-owned library rows. YouTube titles/stats do not live here. */
export const referenceItems = pgTable(
  "reference_items",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: referenceItemKind("kind").notNull(),
    url: text("url"),
    youtubeId: text("youtube_id"),
    canonicalKey: text("canonical_key"),
    title: text("title"),
    notes: text("notes"),
    styleLabels: text("style_labels").array().notNull().default([]),
    selected: boolean("selected").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reference_items_user_idx").on(t.userId, t.createdAt),
    index("reference_items_user_kind_idx").on(t.userId, t.kind),
    index("reference_items_youtube_idx").on(t.youtubeId),
    uniqueIndex("reference_items_user_canonical_idx").on(t.userId, t.kind, t.canonicalKey),
  ],
);

export const referenceItemCollections = pgTable(
  "reference_item_collections",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => referenceItems.id, { onDelete: "cascade" }),
    collectionId: text("collection_id")
      .notNull()
      .references(() => referenceCollections.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.collectionId] }),
    index("reference_item_collections_collection_idx").on(t.collectionId),
  ],
);

/**
 * Shared expiring YouTube public metadata. No user_id. Refresh or delete ≤ 30 days.
 * Never Channel Brain / Analytics / Reach.
 */
export const youtubePublicCache = pgTable(
  "youtube_public_cache",
  {
    youtubeId: text("youtube_id").primaryKey(),
    kind: youtubeCacheKind("kind").notNull(),
    title: text("title"),
    description: text("description"),
    thumbUrl: text("thumb_url"),
    channelTitle: text("channel_title"),
    channelYoutubeId: text("channel_youtube_id"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    durationS: integer("duration_s"),
    viewCount: bigint("view_count", { mode: "number" }),
    snippetJson: jsonb("snippet_json"),
    statisticsJson: jsonb("statistics_json"),
    uploadsFetchedAt: timestamp("uploads_fetched_at", { withTimezone: true }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("youtube_public_cache_expires_idx").on(t.expiresAt),
    index("youtube_public_cache_kind_idx").on(t.kind),
    index("youtube_public_cache_channel_idx").on(t.channelYoutubeId),
  ],
);

/** Shared, expiring YouTube channel-search results (public data, ≤ 7 days). */
export const youtubeSearchCache = pgTable(
  "youtube_search_cache",
  {
    queryKey: text("query_key").primaryKey(),
    resultJson: jsonb("result_json").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("youtube_search_cache_expires_idx").on(t.expiresAt)],
);

/** Per-user uncached name searches per Pacific day. */
export const librarySearchUsage = pgTable(
  "library_search_usage",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/** Production settings per creator, so they work with or without a connected YouTube channel. */
export const creatorSettings = pgTable("creator_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  useFaceOnThumbs: boolean("use_face_on_thumbs").notNull().default(true),
  suggestBroll: boolean("suggest_broll").notNull().default(true),
  filmCopyMode: filmCopyMode("film_copy_mode").notNull().default("script"),
  includePublishSources: boolean("include_publish_sources").notNull().default(true),
  extraSeoTags: boolean("extra_seo_tags").notNull().default(false),
  /** Context chip: the 3 most recent picks, newest first (`{ kind, id }`). */
  contextRecent: jsonb("context_recent").$type<Array<{ kind: "collection" | "channel"; id: string }>>().notNull().default([]),
  /** Avatar Teal asked "Which channel is yours?" and the creator answered or skipped. */
  channelStepAnsweredAt: timestamp("channel_step_answered_at", { withTimezone: true }),
  /** First-run tips this creator closed (`lib/help/tips.ts` ids), so they never come back on another device. */
  tipsSeen: jsonb("tips_seen").$type<string[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** New channels each creator added per Pacific day (removing a channel never gives the slot back). */
export const libraryAddUsage = pgTable(
  "library_add_usage",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/** App-wide YouTube Data API use per Pacific day: "other" in units, "search" in search.list calls. */
export const youtubeQuotaUsage = pgTable(
  "youtube_quota_usage",
  {
    day: text("day").notNull(),
    bucket: text("bucket").notNull(),
    units: integer("units").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.bucket] })],
);

/** User-owned suggestion ids per collection. Titles stay in the expiring cache. */
export const librarySuggestions = pgTable("library_suggestions", {
  collectionId: text("collection_id")
    .primaryKey()
    .references(() => referenceCollections.id, { onDelete: "cascade" }),
  channelYoutubeIds: jsonb("channel_youtube_ids").$type<string[]>().notNull(),
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull(),
});

/** Typed contract for later Producer/Research attach. No dump-the-drawer behavior. */
export const referenceVideoAttachments = pgTable(
  "reference_video_attachments",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    videoId: text("video_id")
      .notNull()
      .references(() => videos.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => referenceItems.id, { onDelete: "cascade" }),
    role: referenceAttachmentRole("role").notNull().default("inspiration"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reference_video_attachments_unique_idx").on(t.videoId, t.itemId, t.role),
    index("reference_video_attachments_video_idx").on(t.videoId),
    index("reference_video_attachments_item_idx").on(t.itemId),
  ],
);

export const usersRelations = relations(users, ({ one, many }) => ({
  channel: one(channels, { fields: [users.id], references: [channels.userId] }),
  identityRefs: many(identityRefs),
  identitySettings: one(identitySettings, { fields: [users.id], references: [identitySettings.userId] }),
  identityFields: many(identityFields),
  voiceTranscripts: many(voiceTranscripts),
  voiceClaims: many(voiceClaims),
  feedback: many(feedback),
  referenceCollections: many(referenceCollections),
  referenceItems: many(referenceItems),
  tealChoiceEvents: many(tealChoiceEvents),
  videos: many(videos),
  doctorThreads: many(doctorThreads),
  toolSessions: many(toolSessions),
}));

export const channelsRelations = relations(channels, ({ one, many }) => ({
  user: one(users, { fields: [channels.userId], references: [users.id] }),
  youtubeVideos: many(youtubeVideos),
  videos: many(videos),
  brainProfile: one(brainProfiles, {
    fields: [channels.id],
    references: [brainProfiles.channelId],
  }),
  lessons: many(lessons),
  voiceTranscripts: many(voiceTranscripts),
  voiceClaims: many(voiceClaims),
  feedback: many(feedback),
  tealChoiceEvents: many(tealChoiceEvents),
  doctorThreads: many(doctorThreads),
}));

export const videosRelations = relations(videos, ({ one, many }) => ({
  user: one(users, { fields: [videos.userId], references: [users.id] }),
  channel: one(channels, { fields: [videos.channelId], references: [channels.id] }),
  packages: many(packages),
  sections: many(sections),
  brollMoments: many(brollMoments),
  interventions: many(interventions),
  voiceTranscripts: many(voiceTranscripts),
  voiceClaims: many(voiceClaims),
  feedback: many(feedback),
  referenceAttachments: many(referenceVideoAttachments),
  tealChoiceEvents: many(tealChoiceEvents),
  identityOverride: one(videoIdentityOverrides, {
    fields: [videos.id],
    references: [videoIdentityOverrides.videoId],
  }),
}));

export const identitySettingsRelations = relations(identitySettings, ({ one }) => ({
  user: one(users, { fields: [identitySettings.userId], references: [users.id] }),
}));

export const identityFieldsRelations = relations(identityFields, ({ one }) => ({
  user: one(users, { fields: [identityFields.userId], references: [users.id] }),
}));

export const videoIdentityOverridesRelations = relations(videoIdentityOverrides, ({ one }) => ({
  video: one(videos, { fields: [videoIdentityOverrides.videoId], references: [videos.id] }),
}));

export const referenceCollectionsRelations = relations(referenceCollections, ({ one, many }) => ({
  user: one(users, { fields: [referenceCollections.userId], references: [users.id] }),
  memberships: many(referenceItemCollections),
}));

export const referenceItemsRelations = relations(referenceItems, ({ one, many }) => ({
  user: one(users, { fields: [referenceItems.userId], references: [users.id] }),
  memberships: many(referenceItemCollections),
  attachments: many(referenceVideoAttachments),
}));

export const referenceItemCollectionsRelations = relations(referenceItemCollections, ({ one }) => ({
  item: one(referenceItems, {
    fields: [referenceItemCollections.itemId],
    references: [referenceItems.id],
  }),
  collection: one(referenceCollections, {
    fields: [referenceItemCollections.collectionId],
    references: [referenceCollections.id],
  }),
}));

export const referenceVideoAttachmentsRelations = relations(referenceVideoAttachments, ({ one }) => ({
  video: one(videos, { fields: [referenceVideoAttachments.videoId], references: [videos.id] }),
  item: one(referenceItems, {
    fields: [referenceVideoAttachments.itemId],
    references: [referenceItems.id],
  }),
}));

export const packagesRelations = relations(packages, ({ one }) => ({
  video: one(videos, { fields: [packages.videoId], references: [videos.id] }),
}));

export const sectionsRelations = relations(sections, ({ one, many }) => ({
  video: one(videos, { fields: [sections.videoId], references: [videos.id] }),
  brollMoments: many(brollMoments),
}));

export const feedbackRelations = relations(feedback, ({ one }) => ({
  user: one(users, { fields: [feedback.userId], references: [users.id] }),
  channel: one(channels, { fields: [feedback.channelId], references: [channels.id] }),
  video: one(videos, { fields: [feedback.videoId], references: [videos.id] }),
}));

export const tealChoiceEventsRelations = relations(tealChoiceEvents, ({ one }) => ({
  user: one(users, { fields: [tealChoiceEvents.userId], references: [users.id] }),
  channel: one(channels, { fields: [tealChoiceEvents.channelId], references: [channels.id] }),
  video: one(videos, { fields: [tealChoiceEvents.videoId], references: [videos.id] }),
}));

export const doctorThreadsRelations = relations(doctorThreads, ({ one, many }) => ({
  user: one(users, { fields: [doctorThreads.userId], references: [users.id] }),
  channel: one(channels, { fields: [doctorThreads.channelId], references: [channels.id] }),
  messages: many(doctorMessages),
}));

export const doctorMessagesRelations = relations(doctorMessages, ({ one }) => ({
  thread: one(doctorThreads, { fields: [doctorMessages.threadId], references: [doctorThreads.id] }),
}));

export const toolSessionsRelations = relations(toolSessions, ({ one, many }) => ({
  user: one(users, { fields: [toolSessions.userId], references: [users.id] }),
  channel: one(channels, { fields: [toolSessions.channelId], references: [channels.id] }),
  runs: many(toolRuns),
}));

export const toolRunsRelations = relations(toolRuns, ({ one }) => ({
  session: one(toolSessions, { fields: [toolRuns.sessionId], references: [toolSessions.id] }),
}));

export const aiSpendEvents = pgTable(
  "ai_spend_events",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    /** "usage" (creator pool), "light" (light mode), "system" (no creator). */
    pool: text("pool").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    task: text("task").notNull(),
    tier: text("tier").notNull(),
    /** "reserved" → "ok" | "error"; "blocked" = refused before the provider call. */
    status: text("status").notNull(),
    estimatedMicros: integer("estimated_micros").notNull(),
    actualMicros: integer("actual_micros"),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    period: text("period").notNull(),
    day: text("day").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
  },
  (t) => [
    index("ai_spend_events_user_period_idx").on(t.userId, t.period),
    index("ai_spend_events_user_day_idx").on(t.userId, t.day),
    index("ai_spend_events_created_idx").on(t.createdAt),
    // Image-cap window: billed thumbnail renders since the last reset.
    index("ai_spend_events_thumbnail_created_idx").on(t.createdAt).where(sql`${t.task} = 'thumbnail'`),
  ],
);

export const aiSpendResets = pgTable(
  "ai_spend_resets",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_spend_resets_at_idx").on(t.at)],
);

export const creditPeriods = pgTable(
  "credit_periods",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    granted: integer("granted").notNull(),
    used: integer("used").notNull().default(0),
    held: integer("held").notNull().default(0),
    clipUsed: integer("clip_used").notNull().default(0),
    clipHeld: integer("clip_held").notNull().default(0),
  },
  (t) => [uniqueIndex("credit_periods_user_period_idx").on(t.userId, t.period)],
);

export const creditHolds = pgTable(
  "credit_holds",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    amount: integer("amount").notNull(),
    isClip: boolean("is_clip").notNull().default(false),
    reason: text("reason").notNull(),
    /** "held" → "charged" | "refunded". */
    status: text("status").notNull(),
    /** Part of `amount` taken from bought credit grants (see credit_hold_grants); the rest is plan credits. */
    grantAmount: integer("grant_amount").notNull().default(0),
    /** Best Produce: answers from Best models in stages that committed (durable across workers). */
    bestAnswers: integer("best_answers").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
  },
  (t) => [index("credit_holds_user_period_idx").on(t.userId, t.period)],
);

/** Account deletion: R2 prefixes still to purge, written with the delete so they are never lost. */
export const r2PurgeQueue = pgTable("r2_purge_queue", {
  prefix: text("prefix").primaryKey(),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Bought premium credits: one lot per purchase, spent after plan credits, soonest expiry first. */
export const creditGrants = pgTable(
  "credit_grants",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** "pack" (credit_pack_orders.id) or "manual". */
    source: text("source").notNull(),
    sourceId: text("source_id").notNull(),
    credits: integer("credits").notNull(),
    used: integer("used").notNull().default(0),
    held: integer("held").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("credit_grants_source_idx").on(t.source, t.sourceId),
    index("credit_grants_user_expires_idx").on(t.userId, t.expiresAt),
  ],
);

export const creditHoldGrants = pgTable(
  "credit_hold_grants",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    holdId: text("hold_id").notNull().references(() => creditHolds.id, { onDelete: "cascade" }),
    grantId: text("grant_id").notNull().references(() => creditGrants.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
  },
  (t) => [index("credit_hold_grants_hold_idx").on(t.holdId)],
);
