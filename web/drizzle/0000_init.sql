CREATE TYPE "public"."broll_kind" AS ENUM('film', 'generate');--> statement-breakpoint
CREATE TYPE "public"."broll_status" AS ENUM('idle', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."catalog_kind" AS ENUM('regular', 'short', 'livestream', 'replay', 'scheduled');--> statement-breakpoint
CREATE TYPE "public"."feedback_kind" AS ENUM('bug', 'wrong_pack', 'idea');--> statement-breakpoint
CREATE TYPE "public"."film_copy_mode" AS ENUM('talking', 'script', 'both');--> statement-breakpoint
CREATE TYPE "public"."identity_card" AS ENUM('creator', 'channel', 'creative_thumb', 'creative_script', 'creative_voice');--> statement-breakpoint
CREATE TYPE "public"."identity_kind" AS ENUM('front', 'three_quarter', 'smile');--> statement-breakpoint
CREATE TYPE "public"."identity_override_mode" AS ENUM('inherit', 'force_off', 'force_on');--> statement-breakpoint
CREATE TYPE "public"."identity_provenance" AS ENUM('creator_set', 'youtube_derived', 'teal_derived');--> statement-breakpoint
CREATE TYPE "public"."intervention_actor" AS ENUM('system', 'user', 'ask');--> statement-breakpoint
CREATE TYPE "public"."intervention_block" AS ENUM('package', 'title', 'thumb', 'hook', 'section', 'broll', 'publish', 'research', 'edit', 'kit');--> statement-breakpoint
CREATE TYPE "public"."intervention_stage" AS ENUM('recommended', 'chose', 'changed', 'published', 'metrics', 'lesson');--> statement-breakpoint
CREATE TYPE "public"."lesson_confidence" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."lesson_kind" AS ENUM('packaging', 'content', 'structure');--> statement-breakpoint
CREATE TYPE "public"."package_job" AS ENUM('browse', 'search', 'returning');--> statement-breakpoint
CREATE TYPE "public"."package_slot" AS ENUM('a', 'b', 'c');--> statement-breakpoint
CREATE TYPE "public"."reference_attachment_role" AS ENUM('inspiration', 'style', 'research');--> statement-breakpoint
CREATE TYPE "public"."reference_item_kind" AS ENUM('channel', 'video', 'thumbnail', 'note');--> statement-breakpoint
CREATE TYPE "public"."source_tool" AS ENUM('thumbs', 'script', 'broll');--> statement-breakpoint
CREATE TYPE "public"."teal_choice_event_type" AS ENUM('artifact_generated', 'option_shown', 'option_selected', 'option_rejected', 'artifact_edited', 'recommendation_shown', 'recommendation_accepted', 'recommendation_rejected', 'producer_mutation_applied', 'producer_mutation_undone', 'reference_attached', 'package_used');--> statement-breakpoint
CREATE TYPE "public"."video_kind" AS ENUM('next', 'rescue', 'partial_tool');--> statement-breakpoint
CREATE TYPE "public"."video_status" AS ENUM('producing', 'cut_ready', 'filming', 'published', 'learning');--> statement-breakpoint
CREATE TYPE "public"."video_visibility" AS ENUM('public', 'unlisted', 'private');--> statement-breakpoint
CREATE TYPE "public"."voice_claim_key" AS ENUM('vocabulary', 'cadence', 'hook', 'rhythm', 'structure', 'storytelling', 'sample');--> statement-breakpoint
CREATE TYPE "public"."voice_format" AS ENUM('srt', 'vtt', 'text');--> statement-breakpoint
CREATE TYPE "public"."voice_profile_status" AS ENUM('building', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."voice_source" AS ENUM('identity', 'project_context');--> statement-breakpoint
CREATE TYPE "public"."youtube_cache_kind" AS ENUM('channel', 'video');--> statement-breakpoint
CREATE TABLE "account" (
	"userId" text NOT NULL,
	"type" text NOT NULL,
	"provider" text NOT NULL,
	"providerAccountId" text NOT NULL,
	"refresh_token" text,
	"access_token" text,
	"expires_at" integer,
	"token_type" text,
	"scope" text,
	"id_token" text,
	"session_state" text,
	CONSTRAINT "account_provider_providerAccountId_pk" PRIMARY KEY("provider","providerAccountId")
);
--> statement-breakpoint
CREATE TABLE "ai_spend_events" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"pool" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"task" text NOT NULL,
	"tier" text NOT NULL,
	"status" text NOT NULL,
	"estimated_micros" integer NOT NULL,
	"actual_micros" integer,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"period" text NOT NULL,
	"day" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_spend_resets" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brain_profile" (
	"channel_id" text PRIMARY KEY NOT NULL,
	"packaging_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"content_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"structure_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"creator_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "broll_moments" (
	"id" text PRIMARY KEY NOT NULL,
	"video_id" text NOT NULL,
	"section_id" text,
	"kind" "broll_kind" NOT NULL,
	"title" text NOT NULL,
	"prompt" text NOT NULL,
	"clip_spec_json" jsonb,
	"status" "broll_status" DEFAULT 'idle' NOT NULL,
	"clip_r2_key" text,
	"generations_used" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "caption_cues" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"youtube_video_id" text NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"text" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channels" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"youtube_channel_id" text NOT NULL,
	"title" text NOT NULL,
	"custom_url" text,
	"uploads_playlist_id" text,
	"oauth_scopes" text[] DEFAULT '{}' NOT NULL,
	"reporting_job_basic_id" text,
	"reporting_job_combined_id" text,
	"brain_ready_at" timestamp with time zone,
	"reach_ready_at" timestamp with time zone,
	"captions_ready_at" timestamp with time zone,
	"learn_from_non_public" boolean DEFAULT false NOT NULL,
	"use_face_on_thumbs" boolean DEFAULT true NOT NULL,
	"suggest_broll" boolean DEFAULT true NOT NULL,
	"auto_generate_broll" boolean DEFAULT false NOT NULL,
	"film_copy_mode" "film_copy_mode" DEFAULT 'script' NOT NULL,
	"include_publish_sources" boolean DEFAULT true NOT NULL,
	"extra_seo_tags" boolean DEFAULT false NOT NULL,
	"google_access_lost_at" timestamp with time zone,
	"youtube_data_purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"use_face_on_thumbs" boolean DEFAULT true NOT NULL,
	"suggest_broll" boolean DEFAULT true NOT NULL,
	"film_copy_mode" "film_copy_mode" DEFAULT 'script' NOT NULL,
	"include_publish_sources" boolean DEFAULT true NOT NULL,
	"extra_seo_tags" boolean DEFAULT false NOT NULL,
	"context_recent" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"channel_step_answered_at" timestamp with time zone,
	"tips_seen" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_grants" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"credits" integer NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"held" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_hold_grants" (
	"id" text PRIMARY KEY NOT NULL,
	"hold_id" text NOT NULL,
	"grant_id" text NOT NULL,
	"amount" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_holds" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"period" text NOT NULL,
	"amount" integer NOT NULL,
	"is_clip" boolean DEFAULT false NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"grant_amount" integer DEFAULT 0 NOT NULL,
	"best_answers" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "credit_periods" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"period" text NOT NULL,
	"granted" integer NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"held" integer DEFAULT 0 NOT NULL,
	"clip_used" integer DEFAULT 0 NOT NULL,
	"clip_held" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doctor_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL,
	"role" text NOT NULL,
	"body" text NOT NULL,
	"question_class" text NOT NULL,
	"claim_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"memory_on" boolean DEFAULT true NOT NULL,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doctor_threads" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" text,
	"title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" text,
	"video_id" text,
	"kind" "feedback_kind" NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "generation_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"period_yyyy_mm" text NOT NULL,
	"included_quota" integer NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"extra_packs_purchased" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_fields" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"card" "identity_card" NOT NULL,
	"key" text NOT NULL,
	"value_json" jsonb NOT NULL,
	"provenance" "identity_provenance" NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_refs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"r2_key" text NOT NULL,
	"kind" "identity_kind" NOT NULL,
	"consent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"global_on" boolean DEFAULT true NOT NULL,
	"creator_on" boolean DEFAULT true NOT NULL,
	"channel_on" boolean DEFAULT true NOT NULL,
	"thumb_on" boolean DEFAULT true NOT NULL,
	"script_on" boolean DEFAULT true NOT NULL,
	"voice_on" boolean DEFAULT true NOT NULL,
	"face_approved_set" text,
	"face_approved_at" timestamp with time zone,
	"face_test" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "interventions" (
	"id" text PRIMARY KEY NOT NULL,
	"video_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"stage" "intervention_stage" NOT NULL,
	"block" "intervention_block" NOT NULL,
	"before_json" jsonb,
	"after_json" jsonb,
	"actor" "intervention_actor" DEFAULT 'system' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lessons" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"video_id" text,
	"kind" "lesson_kind" NOT NULL,
	"belief" text NOT NULL,
	"evidence_n" integer DEFAULT 0 NOT NULL,
	"confidence" "lesson_confidence" DEFAULT 'low' NOT NULL,
	"applied" boolean DEFAULT false NOT NULL,
	"ctr_delta" numeric,
	"hold_delta" numeric,
	"baseline_window" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "library_add_usage" (
	"user_id" text NOT NULL,
	"day" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "library_add_usage_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE "library_search_usage" (
	"user_id" text NOT NULL,
	"day" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "library_search_usage_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE "library_suggestions" (
	"collection_id" text PRIMARY KEY NOT NULL,
	"channel_youtube_ids" jsonb NOT NULL,
	"generated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "packages" (
	"id" text PRIMARY KEY NOT NULL,
	"video_id" text NOT NULL,
	"slot" "package_slot" NOT NULL,
	"title" text NOT NULL,
	"thumb_r2_key" text,
	"thumb_spec_json" jsonb,
	"job" "package_job" NOT NULL,
	"why" text,
	"internal_tag" text,
	"recommended" boolean DEFAULT false NOT NULL,
	"chosen" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "r2_purge_queue" (
	"prefix" text PRIMARY KEY NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reach_daily" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"youtube_video_id" text NOT NULL,
	"date" date NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"impressions_ctr" real,
	"traffic_source_type" text DEFAULT 'combined' NOT NULL,
	"traffic_source_detail" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reference_collections" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"role" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reference_item_collections" (
	"item_id" text NOT NULL,
	"collection_id" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reference_item_collections_item_id_collection_id_pk" PRIMARY KEY("item_id","collection_id")
);
--> statement-breakpoint
CREATE TABLE "reference_items" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" "reference_item_kind" NOT NULL,
	"url" text,
	"youtube_id" text,
	"canonical_key" text,
	"title" text,
	"notes" text,
	"style_labels" text[] DEFAULT '{}' NOT NULL,
	"selected" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reference_video_attachments" (
	"id" text PRIMARY KEY NOT NULL,
	"video_id" text NOT NULL,
	"item_id" text NOT NULL,
	"role" "reference_attachment_role" DEFAULT 'inspiration' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "retention_points" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"youtube_video_id" text NOT NULL,
	"elapsed_ratio" real NOT NULL,
	"audience_watch_ratio" real,
	"relative_retention" real
);
--> statement-breakpoint
CREATE TABLE "sections" (
	"id" text PRIMARY KEY NOT NULL,
	"video_id" text NOT NULL,
	"idx" integer NOT NULL,
	"start_label" text NOT NULL,
	"est_s" integer NOT NULL,
	"title" text NOT NULL,
	"talking_points" text NOT NULL,
	"full_script" text NOT NULL,
	"visual_cue" text NOT NULL,
	"locked" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"sessionToken" text PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"expires" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "teal_choice_events" (
	"id" text PRIMARY KEY NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"type" "teal_choice_event_type" NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"video_id" text,
	"artifact_kind" text,
	"artifact_id" text,
	"option_id" text,
	"proposal_event_id" text,
	"parent_event_id" text,
	"intervention_id" text,
	"idempotency_key" text NOT NULL,
	"provenance_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"topic" text NOT NULL,
	"inputs_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" text,
	"tool" text NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"email" text,
	"emailVerified" timestamp,
	"image" text,
	"plan" text,
	"always_best_thumb" boolean,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verificationToken" (
	"identifier" text NOT NULL,
	"token" text NOT NULL,
	"expires" timestamp NOT NULL,
	CONSTRAINT "verificationToken_identifier_token_pk" PRIMARY KEY("identifier","token")
);
--> statement-breakpoint
CREATE TABLE "video_identity_overrides" (
	"video_id" text PRIMARY KEY NOT NULL,
	"global" "identity_override_mode" DEFAULT 'inherit' NOT NULL,
	"creator" "identity_override_mode" DEFAULT 'inherit' NOT NULL,
	"channel" "identity_override_mode" DEFAULT 'inherit' NOT NULL,
	"thumb" "identity_override_mode" DEFAULT 'inherit' NOT NULL,
	"script" "identity_override_mode" DEFAULT 'inherit' NOT NULL,
	"voice" "identity_override_mode" DEFAULT 'inherit' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "videos" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" text,
	"kind" "video_kind" DEFAULT 'next' NOT NULL,
	"status" "video_status" DEFAULT 'cut_ready' NOT NULL,
	"topic_input" text NOT NULL,
	"notes" text,
	"source_url" text,
	"generation_tier" text DEFAULT 'instant' NOT NULL,
	"channel_memory_on" boolean DEFAULT true NOT NULL,
	"target_length_key" text DEFAULT 'auto' NOT NULL,
	"target_word_count" integer,
	"contract_json" jsonb,
	"research_json" jsonb,
	"edit_plan_json" jsonb,
	"kit_json" jsonb,
	"context_json" jsonb,
	"library_selection_json" jsonb,
	"produce_progress_json" jsonb,
	"selected_package_id" text,
	"youtube_video_id" text,
	"likeness_approved_at" timestamp with time zone,
	"source_tool" "source_tool",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_claims" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" text,
	"video_id" text,
	"transcript_id" text NOT NULL,
	"claim_key" "voice_claim_key" NOT NULL,
	"text" text NOT NULL,
	"evidence_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"parse_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"status" "voice_profile_status" DEFAULT 'building' NOT NULL,
	"profile_json" jsonb,
	"source_key" text DEFAULT '' NOT NULL,
	"locked_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"hidden_excerpts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"build_started_at" timestamp with time zone,
	"built_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_transcripts" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" text,
	"video_id" text,
	"source" "voice_source" NOT NULL,
	"format" "voice_format" NOT NULL,
	"filename" text NOT NULL,
	"content_sha256" text NOT NULL,
	"r2_key" text,
	"cue_count" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	"normalized_text" text NOT NULL,
	"cues_json" jsonb NOT NULL,
	"parse_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "youtube_public_cache" (
	"youtube_id" text PRIMARY KEY NOT NULL,
	"kind" "youtube_cache_kind" NOT NULL,
	"title" text,
	"description" text,
	"thumb_url" text,
	"channel_title" text,
	"channel_youtube_id" text,
	"published_at" timestamp with time zone,
	"duration_s" integer,
	"view_count" bigint,
	"snippet_json" jsonb,
	"statistics_json" jsonb,
	"uploads_fetched_at" timestamp with time zone,
	"fetched_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "youtube_quota_usage" (
	"day" text NOT NULL,
	"bucket" text NOT NULL,
	"units" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "youtube_quota_usage_day_bucket_pk" PRIMARY KEY("day","bucket")
);
--> statement-breakpoint
CREATE TABLE "youtube_search_cache" (
	"query_key" text PRIMARY KEY NOT NULL,
	"result_json" jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "youtube_videos" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"youtube_video_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"thumb_url" text,
	"published_at" timestamp with time zone,
	"duration_s" integer,
	"privacy_status" text,
	"visibility" "video_visibility" DEFAULT 'public' NOT NULL,
	"catalog_kind" "catalog_kind" DEFAULT 'regular' NOT NULL,
	"live_broadcast_content" text,
	"live_started_at" timestamp with time zone,
	"live_ended_at" timestamp with time zone,
	"has_face_thumb" boolean,
	"view_count" integer,
	"avg_view_percentage" real,
	"avg_view_duration_s" real,
	"subs_gained" integer,
	"estimated_minutes" real,
	"metadata_fetched_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_spend_events" ADD CONSTRAINT "ai_spend_events_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_profile" ADD CONSTRAINT "brain_profile_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broll_moments" ADD CONSTRAINT "broll_moments_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broll_moments" ADD CONSTRAINT "broll_moments_section_id_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."sections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caption_cues" ADD CONSTRAINT "caption_cues_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_settings" ADD CONSTRAINT "creator_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_grants" ADD CONSTRAINT "credit_grants_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_hold_grants" ADD CONSTRAINT "credit_hold_grants_hold_id_credit_holds_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."credit_holds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_hold_grants" ADD CONSTRAINT "credit_hold_grants_grant_id_credit_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."credit_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_holds" ADD CONSTRAINT "credit_holds_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_periods" ADD CONSTRAINT "credit_periods_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doctor_messages" ADD CONSTRAINT "doctor_messages_thread_id_doctor_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."doctor_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doctor_threads" ADD CONSTRAINT "doctor_threads_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doctor_threads" ADD CONSTRAINT "doctor_threads_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_usage" ADD CONSTRAINT "generation_usage_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_fields" ADD CONSTRAINT "identity_fields_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_refs" ADD CONSTRAINT "identity_refs_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_settings" ADD CONSTRAINT "identity_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interventions" ADD CONSTRAINT "interventions_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_add_usage" ADD CONSTRAINT "library_add_usage_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_search_usage" ADD CONSTRAINT "library_search_usage_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_suggestions" ADD CONSTRAINT "library_suggestions_collection_id_reference_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."reference_collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "packages" ADD CONSTRAINT "packages_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reach_daily" ADD CONSTRAINT "reach_daily_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_collections" ADD CONSTRAINT "reference_collections_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_item_collections" ADD CONSTRAINT "reference_item_collections_item_id_reference_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."reference_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_item_collections" ADD CONSTRAINT "reference_item_collections_collection_id_reference_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."reference_collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_items" ADD CONSTRAINT "reference_items_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_video_attachments" ADD CONSTRAINT "reference_video_attachments_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_video_attachments" ADD CONSTRAINT "reference_video_attachments_item_id_reference_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."reference_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_points" ADD CONSTRAINT "retention_points_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teal_choice_events" ADD CONSTRAINT "teal_choice_events_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teal_choice_events" ADD CONSTRAINT "teal_choice_events_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teal_choice_events" ADD CONSTRAINT "teal_choice_events_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_runs" ADD CONSTRAINT "tool_runs_session_id_tool_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."tool_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_sessions" ADD CONSTRAINT "tool_sessions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_sessions" ADD CONSTRAINT "tool_sessions_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_identity_overrides" ADD CONSTRAINT "video_identity_overrides_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_claims" ADD CONSTRAINT "voice_claims_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_claims" ADD CONSTRAINT "voice_claims_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_claims" ADD CONSTRAINT "voice_claims_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_claims" ADD CONSTRAINT "voice_claims_transcript_id_voice_transcripts_id_fk" FOREIGN KEY ("transcript_id") REFERENCES "public"."voice_transcripts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_profiles" ADD CONSTRAINT "voice_profiles_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_transcripts" ADD CONSTRAINT "voice_transcripts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_transcripts" ADD CONSTRAINT "voice_transcripts_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_transcripts" ADD CONSTRAINT "voice_transcripts_video_id_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "youtube_videos" ADD CONSTRAINT "youtube_videos_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_idx" ON "account" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "ai_spend_events_user_period_idx" ON "ai_spend_events" USING btree ("user_id","period");--> statement-breakpoint
CREATE INDEX "ai_spend_events_user_day_idx" ON "ai_spend_events" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "ai_spend_events_created_idx" ON "ai_spend_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_spend_events_thumbnail_created_idx" ON "ai_spend_events" USING btree ("created_at") WHERE "ai_spend_events"."task" = 'thumbnail';--> statement-breakpoint
CREATE INDEX "ai_spend_resets_at_idx" ON "ai_spend_resets" USING btree ("at");--> statement-breakpoint
CREATE INDEX "broll_moments_video_idx" ON "broll_moments" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "caption_cues_video_idx" ON "caption_cues" USING btree ("youtube_video_id","start_ms");--> statement-breakpoint
CREATE INDEX "caption_cues_channel_idx" ON "caption_cues" USING btree ("channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channels_user_idx" ON "channels" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channels_youtube_idx" ON "channels" USING btree ("youtube_channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_grants_source_idx" ON "credit_grants" USING btree ("source","source_id");--> statement-breakpoint
CREATE INDEX "credit_grants_user_expires_idx" ON "credit_grants" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE INDEX "credit_hold_grants_hold_idx" ON "credit_hold_grants" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "credit_holds_user_period_idx" ON "credit_holds" USING btree ("user_id","period");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_periods_user_period_idx" ON "credit_periods" USING btree ("user_id","period");--> statement-breakpoint
CREATE INDEX "doctor_messages_thread_idx" ON "doctor_messages" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "doctor_threads_user_channel_updated_idx" ON "doctor_threads" USING btree ("user_id","channel_id","updated_at");--> statement-breakpoint
CREATE INDEX "feedback_user_created_idx" ON "feedback" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "generation_usage_period_idx" ON "generation_usage" USING btree ("channel_id","period_yyyy_mm");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_fields_user_card_key_idx" ON "identity_fields" USING btree ("user_id","card","key");--> statement-breakpoint
CREATE INDEX "identity_fields_user_idx" ON "identity_fields" USING btree ("user_id","card");--> statement-breakpoint
CREATE UNIQUE INDEX "identity_refs_user_kind_idx" ON "identity_refs" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX "interventions_video_idx" ON "interventions" USING btree ("video_id","at");--> statement-breakpoint
CREATE INDEX "lessons_channel_applied_idx" ON "lessons" USING btree ("channel_id","applied");--> statement-breakpoint
CREATE INDEX "lessons_video_idx" ON "lessons" USING btree ("video_id");--> statement-breakpoint
CREATE UNIQUE INDEX "packages_video_slot_idx" ON "packages" USING btree ("video_id","slot");--> statement-breakpoint
CREATE UNIQUE INDEX "reach_daily_unique_idx" ON "reach_daily" USING btree ("channel_id","youtube_video_id","date","traffic_source_type","traffic_source_detail");--> statement-breakpoint
CREATE INDEX "reach_daily_video_idx" ON "reach_daily" USING btree ("channel_id","youtube_video_id");--> statement-breakpoint
CREATE INDEX "reference_collections_user_idx" ON "reference_collections" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reference_collections_user_role_idx" ON "reference_collections" USING btree ("user_id","role") WHERE "reference_collections"."role" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "reference_collections_user_name_idx" ON "reference_collections" USING btree ("user_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "reference_collections_user_name_lower_idx" ON "reference_collections" USING btree ("user_id",lower("name"));--> statement-breakpoint
CREATE INDEX "reference_item_collections_collection_idx" ON "reference_item_collections" USING btree ("collection_id");--> statement-breakpoint
CREATE INDEX "reference_items_user_idx" ON "reference_items" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "reference_items_user_kind_idx" ON "reference_items" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX "reference_items_youtube_idx" ON "reference_items" USING btree ("youtube_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reference_items_user_canonical_idx" ON "reference_items" USING btree ("user_id","kind","canonical_key");--> statement-breakpoint
CREATE UNIQUE INDEX "reference_video_attachments_unique_idx" ON "reference_video_attachments" USING btree ("video_id","item_id","role");--> statement-breakpoint
CREATE INDEX "reference_video_attachments_video_idx" ON "reference_video_attachments" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "reference_video_attachments_item_idx" ON "reference_video_attachments" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "retention_points_unique_idx" ON "retention_points" USING btree ("channel_id","youtube_video_id","elapsed_ratio");--> statement-breakpoint
CREATE UNIQUE INDEX "sections_video_idx_idx" ON "sections" USING btree ("video_id","idx");--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "session" USING btree ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "teal_choice_events_idempotency_idx" ON "teal_choice_events" USING btree ("channel_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "teal_choice_events_channel_at_idx" ON "teal_choice_events" USING btree ("channel_id","occurred_at");--> statement-breakpoint
CREATE INDEX "teal_choice_events_video_at_idx" ON "teal_choice_events" USING btree ("video_id","occurred_at");--> statement-breakpoint
CREATE INDEX "teal_choice_events_proposal_idx" ON "teal_choice_events" USING btree ("proposal_event_id");--> statement-breakpoint
CREATE INDEX "teal_choice_events_user_idx" ON "teal_choice_events" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "tool_runs_session_idx" ON "tool_runs" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "tool_sessions_user_updated_idx" ON "tool_sessions" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "tool_sessions_user_tool_idx" ON "tool_sessions" USING btree ("user_id","tool","updated_at");--> statement-breakpoint
CREATE INDEX "videos_channel_idx" ON "videos" USING btree ("channel_id","created_at");--> statement-breakpoint
CREATE INDEX "videos_user_idx" ON "videos" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "videos_rescue_source_uidx" ON "videos" USING btree ("channel_id","youtube_video_id") WHERE "videos"."kind" = 'rescue';--> statement-breakpoint
CREATE UNIQUE INDEX "voice_claims_transcript_key_idx" ON "voice_claims" USING btree ("transcript_id","claim_key");--> statement-breakpoint
CREATE INDEX "voice_claims_user_idx" ON "voice_claims" USING btree ("user_id","claim_key");--> statement-breakpoint
CREATE INDEX "voice_transcripts_user_source_idx" ON "voice_transcripts" USING btree ("user_id","source","created_at");--> statement-breakpoint
CREATE INDEX "voice_transcripts_video_idx" ON "voice_transcripts" USING btree ("video_id");--> statement-breakpoint
CREATE UNIQUE INDEX "voice_transcripts_identity_hash_idx" ON "voice_transcripts" USING btree ("user_id","content_sha256") WHERE "voice_transcripts"."source" = 'identity';--> statement-breakpoint
CREATE UNIQUE INDEX "voice_transcripts_video_hash_idx" ON "voice_transcripts" USING btree ("video_id","content_sha256") WHERE "voice_transcripts"."source" = 'project_context';--> statement-breakpoint
CREATE INDEX "youtube_public_cache_expires_idx" ON "youtube_public_cache" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "youtube_public_cache_kind_idx" ON "youtube_public_cache" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "youtube_public_cache_channel_idx" ON "youtube_public_cache" USING btree ("channel_youtube_id");--> statement-breakpoint
CREATE INDEX "youtube_search_cache_expires_idx" ON "youtube_search_cache" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "youtube_videos_channel_yt_idx" ON "youtube_videos" USING btree ("channel_id","youtube_video_id");--> statement-breakpoint
CREATE INDEX "youtube_videos_published_idx" ON "youtube_videos" USING btree ("channel_id","published_at");--> statement-breakpoint
CREATE INDEX "youtube_videos_visibility_idx" ON "youtube_videos" USING btree ("channel_id","visibility");