import { and, asc, eq, lt, ne, or, sql } from "drizzle-orm";
import { getDb, schema } from "../db/index.ts";
import {
  applyProfileEdit,
  excerptId,
  parseStoredProfile,
  withoutHiddenExcerpts,
  type VoiceProfile,
  type VoiceProfileEditableKey,
  type VoiceSourceText,
} from "./profile.ts";

/** A build that has run this long is treated as dead (the worker was killed), so another may start. */
export const VOICE_BUILD_STALE_MS = 5 * 60_000;

export type VoiceProfileState = {
  status: "building" | "ready" | "failed";
  /** With the creator's hidden excerpts already removed. */
  profile: VoiceProfile | null;
  sourceKey: string;
  lockedKeys: string[];
  hiddenExcerpts: string[];
  error: string | null;
  buildStartedAt: Date | null;
  builtAt: Date | null;
};

/** The creator's Identity voice evidence (captions and pasted scripts), oldest first. */
export async function loadVoiceSources(userId: string): Promise<VoiceSourceText[]> {
  const vt = schema.voiceTranscripts;
  const rows = await getDb()
    .select({ id: vt.id, filename: vt.filename, format: vt.format, text: vt.normalizedText, durationMs: vt.durationMs })
    .from(vt)
    .where(and(eq(vt.userId, userId), eq(vt.source, "identity")))
    .orderBy(asc(vt.createdAt));
  return rows;
}

export async function getVoiceProfileState(userId: string): Promise<VoiceProfileState | null> {
  const [row] = await getDb().select().from(schema.voiceProfiles).where(eq(schema.voiceProfiles.userId, userId)).limit(1);
  if (!row) return null;
  const parsed = parseStoredProfile(row.profileJson);
  const hidden = Array.isArray(row.hiddenExcerpts) ? row.hiddenExcerpts : [];
  return {
    status: row.status,
    profile: parsed ? withoutHiddenExcerpts(parsed, hidden) : null,
    sourceKey: row.sourceKey,
    lockedKeys: Array.isArray(row.lockedKeys) ? row.lockedKeys : [],
    hiddenExcerpts: hidden,
    error: row.error,
    buildStartedAt: row.buildStartedAt,
    builtAt: row.builtAt,
  };
}

/** The profile engines write with. A rebuild in progress keeps serving the last good profile. */
export async function loadVoiceProfileForEngines(userId: string): Promise<VoiceProfile | null> {
  const state = await getVoiceProfileState(userId);
  return state?.profile ?? null;
}

export function buildLooksStuck(state: Pick<VoiceProfileState, "status" | "buildStartedAt">, now = new Date()): boolean {
  return state.status === "building" && (!state.buildStartedAt || now.getTime() - state.buildStartedAt.getTime() > VOICE_BUILD_STALE_MS);
}

/**
 * Marks a build as started. False when another build started less than VOICE_BUILD_STALE_MS ago,
 * so two uploads in a row don't pay for two model calls at once.
 */
export async function claimVoiceBuild(userId: string, now = new Date()): Promise<boolean> {
  const vp = schema.voiceProfiles;
  const staleBefore = new Date(now.getTime() - VOICE_BUILD_STALE_MS);
  const claimed = await getDb()
    .insert(vp)
    .values({ userId, status: "building", buildStartedAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: vp.userId,
      set: { status: "building", buildStartedAt: now, updatedAt: now },
      setWhere: or(ne(vp.status, "building"), lt(vp.buildStartedAt, staleBefore), sql`${vp.buildStartedAt} IS NULL`),
    })
    .returning({ userId: vp.userId });
  return claimed.length > 0;
}

export async function finishVoiceBuild(
  userId: string,
  input: { sourceKey: string; profile: VoiceProfile; note?: string | null },
): Promise<void> {
  const now = new Date();
  await getDb()
    .update(schema.voiceProfiles)
    .set({
      status: "ready",
      profileJson: input.profile as unknown as Record<string, unknown>,
      sourceKey: input.sourceKey,
      error: input.note ?? null,
      builtAt: now,
      updatedAt: now,
    })
    .where(eq(schema.voiceProfiles.userId, userId));
}

/** A failed build keeps the last good profile (if any) so scripts keep their voice. */
export async function failVoiceBuild(userId: string, error: string): Promise<void> {
  const vp = schema.voiceProfiles;
  await getDb()
    .update(vp)
    .set({
      status: sql`CASE WHEN ${vp.profileJson} IS NULL THEN 'failed'::voice_profile_status ELSE 'ready'::voice_profile_status END`,
      error: error.slice(0, 300),
      updatedAt: new Date(),
    })
    .where(eq(vp.userId, userId));
}

export async function deleteVoiceProfile(userId: string): Promise<void> {
  await getDb().delete(schema.voiceProfiles).where(eq(schema.voiceProfiles.userId, userId));
}

/** A creator edit: the value is saved and the key locked, so rebuilds keep it. */
export async function saveVoiceProfileEdit(
  userId: string,
  key: VoiceProfileEditableKey,
  value: string,
): Promise<{ ok: true } | { error: string }> {
  const db = getDb();
  const vp = schema.voiceProfiles;
  const [row] = await db.select().from(vp).where(eq(vp.userId, userId)).limit(1);
  const profile = parseStoredProfile(row?.profileJson);
  if (!row || !profile) return { error: "Your voice profile isn't ready yet." };
  const next = applyProfileEdit(profile, key, value);
  const locked = [...new Set([...(row.lockedKeys ?? []), key])];
  await db
    .update(vp)
    .set({ profileJson: next as unknown as Record<string, unknown>, lockedKeys: locked, updatedAt: new Date() })
    .where(eq(vp.userId, userId));
  return { ok: true };
}

/** Lets Teal manage a field again; the next rebuild replaces the creator's value. */
export async function unlockVoiceProfileKey(userId: string, key: VoiceProfileEditableKey): Promise<void> {
  const vp = schema.voiceProfiles;
  const [row] = await getDb().select({ lockedKeys: vp.lockedKeys }).from(vp).where(eq(vp.userId, userId)).limit(1);
  if (!row) return;
  await getDb()
    .update(vp)
    .set({ lockedKeys: (row.lockedKeys ?? []).filter((item) => item !== key), updatedAt: new Date() })
    .where(eq(vp.userId, userId));
}

/** "Not how I talk": the excerpt is never shown to a model again, through rebuilds too. */
export async function hideVoiceExcerpt(userId: string, id: string): Promise<void> {
  if (!/^[0-9a-f]{16}$/.test(id)) return;
  const vp = schema.voiceProfiles;
  const [row] = await getDb().select({ hidden: vp.hiddenExcerpts }).from(vp).where(eq(vp.userId, userId)).limit(1);
  if (!row) return;
  const hidden = [...new Set([...(row.hidden ?? []), id])].slice(-100);
  await getDb().update(vp).set({ hiddenExcerpts: hidden, updatedAt: new Date() }).where(eq(vp.userId, userId));
}

export { excerptId };
