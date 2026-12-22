import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { loadVerifiedLessons } from "@/lib/brain/lessons";
import type { BrainPriors, IdentityInput } from "@/lib/engines";
import { getProductionSettings } from "@/lib/settings/creator-settings";
import { assembleIntelligence, readChannelFacts } from "@/lib/intelligence/assemble";
import { loadChannelChoiceLoopFromDb } from "@/lib/intelligence/teal-choice-record";
import { loadIdentityForUser } from "@/lib/identity/store";
import { loadIdentityVoiceClaims } from "@/lib/voice/store";
import { loadVoiceProfileForEngines } from "@/lib/voice/profile-store";
import { voicePrompt } from "@/lib/voice/prompt-block";
import type { ProduceBestSize } from "@/lib/llm/best";
import { aspectClaims, thumbnailReferenceRows } from "@/lib/reference-library/aspect-claims";
import { styleNotesFor, visionDescriber } from "@/lib/reference-library/thumb-style";
import { loadMyChannelPublicProfile, publicProfileClaims } from "@/lib/reference-library/public-profile";
import { buildContextPack } from "@/lib/reference-library/context-chip";
import type { IntelligenceClaim } from "@/lib/intelligence/types";
import {
  listDiscoveredVideosForChannels,
  listVideoLibraryEvidenceItems,
  trackedChannelYoutubeIds,
} from "@/lib/reference-library";

export async function loadEngineContext(
  channelId: string | null,
  userId: string,
  options?: {
    channelMemoryOn?: boolean;
    videoVoice?: IntelligenceClaim[];
    videoId?: string;
    topic?: string;
    /** Only the Thumbnail stage pays for vision style notes; other stages reuse cached notes. */
    describeThumbnails?: boolean;
  },
) {
  const channelMemoryOn = options?.channelMemoryOn !== false;
  const db = getDb();
  const ownedChannelId = channelId;
  const [profile] = channelMemoryOn && ownedChannelId
    ? await db
        .select()
        .from(schema.brainProfiles)
        .where(eq(schema.brainProfiles.channelId, ownedChannelId))
        .limit(1)
    : [undefined];
  const production = await getProductionSettings(userId);
  const useFaceOnThumbs = production.useFaceOnThumbs;
  const suggestBroll = production.suggestBroll;
  const brain: BrainPriors = channelMemoryOn
    ? {
        packaging: (profile?.packagingJson as Record<string, unknown>) ?? {},
        content: (profile?.contentJson as Record<string, unknown>) ?? {},
        structure: (profile?.structureJson as Record<string, unknown>) ?? {},
        creator: (profile?.creatorJson as Record<string, unknown>) ?? {},
        ready: Boolean(profile),
      }
    : {
        packaging: {},
        content: {},
        structure: {},
        creator: {},
        ready: false,
      };
  const identity: IdentityInput = await loadIdentityForUser({
    userId,
    videoId: options?.videoId,
    channelFaceFallback: useFaceOnThumbs,
  });
  const lessons = channelMemoryOn && ownedChannelId ? await loadVerifiedLessons(ownedChannelId) : [];
  // A built voice profile replaces the per-file caption notes: it reads every source at once.
  const voiceProfile = identity.enabled?.voice === false ? null : await loadVoiceProfileForEngines(userId);
  const identityVoice =
    identity.enabled?.voice === false || voiceProfile
      ? []
      : await loadIdentityVoiceClaims({ userId, channelId: ownedChannelId });
  const { events: choiceEvents, outcomes: choiceOutcomes } =
    channelMemoryOn && ownedChannelId
      ? await loadChannelChoiceLoopFromDb(ownedChannelId, true, db)
      : { events: [], outcomes: [] };
  let intelligence = assembleIntelligence({
    channelId: ownedChannelId,
    memoryOn: channelMemoryOn,
    facts:
      channelMemoryOn && ownedChannelId && profile
        ? readChannelFacts(
            ownedChannelId,
            (profile.packagingJson as Record<string, unknown>) ?? {},
            (profile.contentJson as Record<string, unknown>) ?? {},
          )
        : null,
    lessons,
    identityVoice,
    videoVoice: options?.videoVoice,
    choiceEvents,
    choiceOutcomes,
  });

  // No connected Brain: fall back to the public profile of the creator's first My channels entry
  // (channel context spec §5). Brain first, then the public profile, then Identity only.
  const publicProfile = channelMemoryOn && !profile ? await loadMyChannelPublicProfile(db, userId) : null;
  if (publicProfile) {
    intelligence = { ...intelligence, claims: [...intelligence.claims, ...publicProfileClaims(publicProfile)] };
  }

  if (options?.videoId) {
    const attached = await listVideoLibraryEvidenceItems(db, userId, options.videoId);
    const discovered = await listDiscoveredVideosForChannels(db, trackedChannelYoutubeIds(attached.items));
    // Per-message budget (spec §6): at most 5 channels with one profile paragraph each, 12 videos.
    const pack = buildContextPack({
      query: options.topic ?? "",
      selection: { collectionIds: [], itemIds: attached.items.map((item) => item.id) },
      items: attached.items,
      publicByYoutubeId: attached.publicByYoutubeId,
      videos: discovered,
      myChannelsCollectionId: attached.myChannelsCollectionId,
    });
    const fallbackId = publicProfile?.youtubeId;
    const aspectInput = {
      items: attached.items,
      aspects: attached.aspects,
      publicByYoutubeId: attached.publicByYoutubeId,
      discovered,
      now: new Date(),
    };
    // "Thumbnails like this": a vision model reads each reference image once (cached with the row).
    const describe = options.describeThumbnails === true;
    const styleNotes = await styleNotesFor(db, thumbnailReferenceRows(aspectInput), {
      describe,
      describer: describe ? visionDescriber() : null,
    });
    const likeThis = aspectClaims({ ...aspectInput, styleNotes });
    intelligence = {
      ...intelligence,
      // The fallback profile already covers the creator's own channel; skip its duplicate paragraph.
      claims: [
        ...intelligence.claims,
        ...pack.claims.filter((claim) => !fallbackId || claim.id !== `context-channel:${fallbackId}`),
        ...likeThis,
      ],
    };
  }

  return {
    brain,
    identity,
    suggestBroll,
    lessons,
    intelligence,
    publicProfile,
    voice: voicePrompt(voiceProfile),
    includePublishSources: production.includePublishSources,
  };
}

/**
 * The Best price of a whole Produce: `produceVoice` when its Script stage would run the
 * creator-voice pass, the same test `loadEngineContext` makes (Identity → Voice on for the account, and for
 * the Video when given, and a voice profile built); else `produce`.
 */
export async function produceBestSize(userId: string, videoId?: string): Promise<ProduceBestSize> {
  const identity = await loadIdentityForUser({ userId, videoId });
  if (identity.enabled?.voice === false) return "produce";
  return (await loadVoiceProfileForEngines(userId)) ? "produceVoice" : "produce";
}

/**
 * The writing voice for one Video's Ask Teal edits: on unless Identity → Voice is off for the
 * account or for this Video.
 */
export async function loadVideoVoice(userId: string, videoId: string) {
  const identity = await loadIdentityForUser({ userId, videoId });
  if (identity.enabled?.voice === false) return null;
  return voicePrompt(await loadVoiceProfileForEngines(userId));
}
