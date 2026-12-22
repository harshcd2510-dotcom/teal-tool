import { safeErrorDetail } from "../log/safe-error.ts";
import {
  measuredProfile,
  mergeLockedProfile,
  parseStoredProfile,
  profileFromModel,
  voiceProfileModelSchema,
  voiceProfilePrompt,
  voiceSourceKey,
  voiceStats,
  type VoiceProfile,
  type VoiceSourceText,
} from "./profile.ts";
import {
  claimVoiceBuild,
  deleteVoiceProfile,
  failVoiceBuild,
  finishVoiceBuild,
  loadVoiceSources,
} from "./profile-store.ts";
import { getDb, schema } from "../db/index.ts";
import { eq } from "drizzle-orm";

export type DescribeVoice = (prompt: { system: string; user: string }) => Promise<unknown>;

export type VoiceBuildOutcome = "ready" | "measured_only" | "empty" | "busy" | "failed";

/** The model call, kept behind a seam so tests and no-key setups don't need a provider. */
async function defaultDescriber(): Promise<DescribeVoice | null> {
  const { completeJson, llmConfigured } = await import("../llm/index.ts");
  if (!llmConfigured()) return null;
  return (prompt) =>
    completeJson<unknown>({
      system: prompt.system,
      user: prompt.user,
      schemaName: "voiceProfile",
      task: "voice_profile",
      accept: (value) => voiceProfileModelSchema.safeParse(value).success,
    });
}

async function previousState(userId: string): Promise<{ profile: VoiceProfile | null; lockedKeys: string[] }> {
  const [row] = await getDb()
    .select({ profileJson: schema.voiceProfiles.profileJson, lockedKeys: schema.voiceProfiles.lockedKeys })
    .from(schema.voiceProfiles)
    .where(eq(schema.voiceProfiles.userId, userId))
    .limit(1);
  return { profile: parseStoredProfile(row?.profileJson), lockedKeys: row?.lockedKeys ?? [] };
}

/** Creator-facing notes for a profile that only has the counted basics (shown in Identity → Voice). */
const BASICS_ONLY_NOTE = "Teal could only count the basics this time: language, pace and sentence length.";
const TRY_AGAIN = " Rebuild to try again.";

/** Pure part of a build: measured profile, enriched by the model when it answers. */
export async function describeVoice(
  sources: VoiceSourceText[],
  describe: DescribeVoice | null,
): Promise<{ profile: VoiceProfile; note: string | null }> {
  const measured = measuredProfile(sources);
  if (!describe) return { profile: measured, note: BASICS_ONLY_NOTE };
  try {
    const raw = await describe(voiceProfilePrompt(sources, voiceStats(sources)));
    const parsed = voiceProfileModelSchema.safeParse(raw);
    if (!parsed.success) return { profile: measured, note: BASICS_ONLY_NOTE + TRY_AGAIN };
    return { profile: profileFromModel(parsed.data, sources, measured), note: null };
  } catch (error) {
    console.error("Voice profile model call failed", safeErrorDetail(error));
    return { profile: measured, note: BASICS_ONLY_NOTE + TRY_AGAIN };
  }
}

/**
 * Rebuilds the creator's voice profile from their current evidence. Background work: the creator
 * isn't charged. If evidence changes while a build runs, it builds once more.
 */
export async function rebuildVoiceProfile(
  userId: string,
  options: { describe?: DescribeVoice | null } = {},
): Promise<VoiceBuildOutcome> {
  if (!(await claimVoiceBuild(userId))) return "busy";
  let outcome: VoiceBuildOutcome = "failed";
  try {
    const describe = options.describe !== undefined ? options.describe : await defaultDescriber();
    for (let round = 0; round < 2; round += 1) {
      const sources = await loadVoiceSources(userId);
      if (sources.length === 0) {
        await deleteVoiceProfile(userId);
        return "empty";
      }
      const key = voiceSourceKey(sources);
      const previous = await previousState(userId);
      const built = await describeVoice(sources, describe);
      // The model failed this time but described the voice before: keep that profile (now marked
      // out of date) rather than fall back to counts only.
      if (describe && built.profile.basis === "measured" && previous.profile?.basis === "model") {
        await failVoiceBuild(userId, "Couldn't update from your latest samples, so Teal kept your last profile. Rebuild to try again.");
        return "failed";
      }
      const profile = mergeLockedProfile(built.profile, previous.profile, previous.lockedKeys);
      await finishVoiceBuild(userId, { sourceKey: key, profile, note: built.note });
      outcome = built.profile.basis === "model" ? "ready" : "measured_only";
      // An upload or removal landed during the model call: build again from the new set.
      const after = voiceSourceKey(await loadVoiceSources(userId));
      if (after === key || !(await claimVoiceBuild(userId))) break;
    }
    return outcome;
  } catch (error) {
    console.error("Voice profile build failed", safeErrorDetail(error));
    await failVoiceBuild(userId, "Teal couldn't build your voice profile. Try Rebuild.").catch(() => undefined);
    return "failed";
  }
}
