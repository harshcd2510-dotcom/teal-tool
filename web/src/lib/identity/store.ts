import { and, eq, ne } from "drizzle-orm";
import { updateProductionSettings } from "@/lib/settings/creator-settings";
import { getDb, schema } from "@/lib/db";
import type { IdentityInput } from "@/lib/engines/types";
import { assembleIdentityInput } from "./assemble.ts";
import { FACE_USAGE_KEY, isAllowedYoutubeSeedKey, isForbiddenIdentityMetricKey } from "./catalog.ts";
import {
  encodedStyleReferences,
  isStyleReferencesKey,
  parseStyleReferences,
  STYLE_REFERENCES_KEY,
} from "./style-references.ts";
import {
  faceApproved,
  faceCardStatus,
  faceSetId,
  parseFaceTest,
  type FaceCardStatus,
  type FaceRefRecord,
  type FaceTestRecord,
} from "./face.ts";
import { applyChoiceReadToIdentity, applyLessonToIdentity } from "./lessons-guard.ts";
import { defaultIdentitySettings, defaultVideoOverride, faceUsageAllows } from "./resolve.ts";
import type {
  IdentityCard,
  IdentityFieldRecord,
  IdentityFieldValue,
  IdentityProvenance,
  IdentitySection,
  IdentitySettings,
  VideoIdentityOverride,
} from "./types.ts";
import { isIdentityOverrideMode, isIdentitySection } from "./types.ts";

export type IdentityWriteResult = { ok: true } | { ok: false; error: string };

type IdentityFieldRow = typeof schema.identityFields.$inferSelect;
type IdentitySettingsRow = typeof schema.identitySettings.$inferSelect;
type VideoOverrideRow = typeof schema.videoIdentityOverrides.$inferSelect;

function asFieldValue(value: unknown): IdentityFieldValue {
  if (value == null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function toSettings(userId: string, row: IdentitySettingsRow | undefined): IdentitySettings {
  if (!row) return defaultIdentitySettings(userId);
  return {
    userId: row.userId,
    globalOn: row.globalOn,
    creatorOn: row.creatorOn,
    channelOn: row.channelOn,
    thumbOn: row.thumbOn,
    scriptOn: row.scriptOn,
    voiceOn: row.voiceOn,
    updatedAt: row.updatedAt,
  };
}

function toField(row: IdentityFieldRow): IdentityFieldRecord {
  return {
    id: row.id,
    userId: row.userId,
    card: row.card,
    key: row.key,
    value: asFieldValue(row.valueJson),
    provenance: row.provenance,
    locked: row.locked,
    updatedAt: row.updatedAt,
  };
}

function toOverride(videoId: string, row: VideoOverrideRow | undefined): VideoIdentityOverride {
  if (!row) return defaultVideoOverride(videoId);
  return {
    videoId: row.videoId,
    global: row.global,
    creator: row.creator,
    channel: row.channel,
    thumb: row.thumb,
    script: row.script,
    voice: row.voice,
  };
}

function normalizeValue(value: unknown): IdentityFieldValue {
  if (Array.isArray(value)) {
    const items = value.map((item) => String(item).trim()).filter(Boolean);
    return items;
  }
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (value == null) return "";
  return String(value);
}

function isEmptyValue(value: IdentityFieldValue): boolean {
  if (value == null) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export async function getIdentitySettings(userId: string): Promise<IdentitySettings> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.identitySettings)
    .where(eq(schema.identitySettings.userId, userId))
    .limit(1);
  return toSettings(userId, row);
}

export async function saveIdentitySettings(
  userId: string,
  patch: Partial<Omit<IdentitySettings, "userId" | "updatedAt">>,
): Promise<IdentitySettings> {
  const db = getDb();
  const next = { ...patch, updatedAt: new Date() };
  const [row] = await db
    .insert(schema.identitySettings)
    .values({ userId, ...next })
    .onConflictDoUpdate({
      target: schema.identitySettings.userId,
      set: next,
    })
    .returning();
  return toSettings(userId, row);
}

export async function listIdentityFields(userId: string, card?: IdentityCard): Promise<IdentityFieldRecord[]> {
  const db = getDb();
  const rows = card
    ? await db
        .select()
        .from(schema.identityFields)
        .where(and(eq(schema.identityFields.userId, userId), eq(schema.identityFields.card, card)))
    : await db.select().from(schema.identityFields).where(eq(schema.identityFields.userId, userId));
  return rows.map(toField);
}

export async function getIdentityField(
  userId: string,
  card: IdentityCard,
  key: string,
): Promise<IdentityFieldRecord | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.identityFields)
    .where(
      and(
        eq(schema.identityFields.userId, userId),
        eq(schema.identityFields.card, card),
        eq(schema.identityFields.key, key),
      ),
    )
    .limit(1);
  return row ? toField(row) : null;
}

async function writeField(input: {
  userId: string;
  card: IdentityCard;
  key: string;
  value: unknown;
  provenance: IdentityProvenance;
  locked?: boolean;
}): Promise<IdentityWriteResult> {
  if (isForbiddenIdentityMetricKey(input.key) && input.provenance !== "creator_set") {
    return { ok: false, error: "Identity does not store channel CTR, hold, or lift." };
  }
  if (input.key === STYLE_REFERENCES_KEY && input.card !== "creative_thumb") {
    return { ok: false, error: "Thumbnail Style References belong on the Creative Card Thumbnail." };
  }
  if (isStyleReferencesKey(input.card, input.key) && input.provenance !== "creator_set") {
    return { ok: false, error: "Thumbnail Style References are creator-promoted only." };
  }
  const value = isStyleReferencesKey(input.card, input.key)
    ? encodedStyleReferences(parseStyleReferences(input.value))
    : normalizeValue(input.value);
  const db = getDb();
  const existing = await getIdentityField(input.userId, input.card, input.key);
  if (existing?.locked && input.provenance !== "creator_set") {
    return { ok: false, error: "This field is locked." };
  }
  const mayUpdate = input.provenance === "creator_set"
    ? undefined
    : and(
        eq(schema.identityFields.locked, false),
        input.provenance === "youtube_derived"
          ? ne(schema.identityFields.provenance, "creator_set")
          : undefined,
      );
  if (isEmptyValue(value)) {
    if (!existing) return { ok: true };
    const deleted = await db
      .delete(schema.identityFields)
      .where(
        and(
          eq(schema.identityFields.userId, input.userId),
          eq(schema.identityFields.card, input.card),
          eq(schema.identityFields.key, input.key),
          mayUpdate,
        ),
      ).returning({ id: schema.identityFields.id });
    return deleted.length || input.provenance === "youtube_derived"
      ? { ok: true }
      : { ok: false, error: "This field is locked." };
  }

  const written = await db
    .insert(schema.identityFields)
    .values({
      userId: input.userId,
      card: input.card,
      key: input.key,
      valueJson: value,
      provenance: input.provenance,
      locked: input.locked ?? false,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [schema.identityFields.userId, schema.identityFields.card, schema.identityFields.key],
      set: {
        valueJson: value,
        provenance: input.provenance,
        ...(input.provenance === "creator_set" && input.locked !== undefined ? { locked: input.locked } : {}),
        updatedAt: new Date(),
      },
      setWhere: mayUpdate,
    }).returning({ id: schema.identityFields.id });
  if (!written.length) {
    return input.provenance === "youtube_derived"
      ? { ok: true }
      : { ok: false, error: "This field is locked." };
  }

  if (input.card === "creative_thumb" && input.key === FACE_USAGE_KEY) {
    await syncFaceUsageSetting(input.userId, faceUsageAllows(value, true));
  }
  return { ok: true };
}

export async function saveIdentityField(input: {
  userId: string;
  card: IdentityCard;
  key: string;
  value: unknown;
  locked?: boolean;
}): Promise<IdentityWriteResult> {
  return writeField({ ...input, provenance: "creator_set" });
}

export async function lockIdentityField(input: {
  userId: string;
  card: IdentityCard;
  key: string;
  locked: boolean;
}): Promise<IdentityWriteResult> {
  const existing = await getIdentityField(input.userId, input.card, input.key);
  if (!existing) return { ok: false, error: "Save this field before locking it." };
  const db = getDb();
  await db
    .update(schema.identityFields)
    .set({ locked: input.locked, updatedAt: new Date() })
    .where(
      and(
        eq(schema.identityFields.userId, input.userId),
        eq(schema.identityFields.card, input.card),
        eq(schema.identityFields.key, input.key),
      ),
    );
  return { ok: true };
}

export async function acceptTealSuggestion(input: {
  userId: string;
  card: IdentityCard;
  key: string;
  value: unknown;
}): Promise<IdentityWriteResult> {
  return writeField({ ...input, provenance: "teal_derived" });
}

export async function seedYoutubeDerivedField(input: {
  userId: string;
  card: IdentityCard;
  key: string;
  value: unknown;
}): Promise<IdentityWriteResult> {
  if (!isAllowedYoutubeSeedKey(input.card, input.key)) {
    return { ok: false, error: "YouTube may seed the channel name only. CTR and hold stay on Analytics." };
  }
  const existing = await getIdentityField(input.userId, input.card, input.key);
  if (existing?.locked || existing?.provenance === "creator_set") return { ok: true };
  return writeField({ ...input, provenance: "youtube_derived" });
}

/** Explicit Library promote only. Never called from lessons, ingest, or Auto. */
export async function promoteExplicitIdentityField(input: {
  userId: string;
  card: IdentityCard;
  key: string;
  value: unknown;
}): Promise<IdentityWriteResult> {
  if (!isStyleReferencesKey(input.card, input.key)) {
    return {
      ok: false,
      error: "Only an explicit Thumbnail Style Reference can be promoted into Identity from Library.",
    };
  }
  return saveIdentityField(input);
}

export async function getVideoIdentityOverride(videoId: string): Promise<VideoIdentityOverride> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.videoIdentityOverrides)
    .where(eq(schema.videoIdentityOverrides.videoId, videoId))
    .limit(1);
  return toOverride(videoId, row);
}

export async function saveVideoIdentityOverride(
  videoId: string,
  patch: Partial<Omit<VideoIdentityOverride, "videoId">>,
): Promise<VideoIdentityOverride> {
  const next = { ...patch, updatedAt: new Date() };
  for (const [key, value] of Object.entries(next)) {
    if (key === "updatedAt") continue;
    if (!isIdentityOverrideMode(String(value))) {
      throw new Error(`Invalid Identity override: ${key}`);
    }
  }
  const db = getDb();
  const [row] = await db
    .insert(schema.videoIdentityOverrides)
    .values({ videoId, ...next })
    .onConflictDoUpdate({
      target: schema.videoIdentityOverrides.videoId,
      set: next,
    })
    .returning();
  return toOverride(videoId, row);
}

export function parseOverridePatch(form: Record<string, unknown>): Partial<Omit<VideoIdentityOverride, "videoId">> {
  const patch: Partial<Omit<VideoIdentityOverride, "videoId">> = {};
  for (const section of ["global", "creator", "channel", "thumb", "script", "voice"] as const) {
    const raw = form[section];
    if (typeof raw === "string" && isIdentityOverrideMode(raw)) patch[section] = raw;
  }
  return patch;
}

export function parseSettingsPatch(form: Record<string, unknown>): Partial<Omit<IdentitySettings, "userId" | "updatedAt">> {
  const patch: Partial<Omit<IdentitySettings, "userId" | "updatedAt">> = {};
  const map: Record<string, keyof Omit<IdentitySettings, "userId" | "updatedAt">> = {
    global: "globalOn",
    creator: "creatorOn",
    channel: "channelOn",
    thumb: "thumbOn",
    script: "scriptOn",
    voice: "voiceOn",
  };
  for (const [from, to] of Object.entries(map)) {
    if (!(from in form) && !(to in form)) continue;
    const raw = form[to] ?? form[from];
    if (raw === undefined) continue;
    if (raw === false || raw === "false" || raw === "off" || raw === "0") patch[to] = false;
    else patch[to] = true;
  }
  return patch;
}

export { applyChoiceReadToIdentity, applyLessonToIdentity };

export async function loadIdentityForUser(input: {
  userId: string;
  videoId?: string | null;
  channelFaceFallback?: boolean;
}): Promise<IdentityInput> {
  const [settings, fields, face, override] = await Promise.all([
    getIdentitySettings(input.userId),
    listIdentityFields(input.userId),
    loadFaceCard(input.userId),
    input.videoId ? getVideoIdentityOverride(input.videoId) : Promise.resolve(null),
  ]);
  return assembleIdentityInput({
    settings,
    fields,
    refs: face.refs.map((ref) => ({ kind: ref.kind, r2Key: ref.r2Key })),
    override,
    channelFaceFallback: input.channelFaceFallback,
    faceApproved: faceApproved(face.setId, face.approvedSet),
  });
}

export type FaceCardState = {
  refs: FaceRefRecord[];
  setId: string | null;
  approvedSet: string | null;
  approvedAt: Date | null;
  test: FaceTestRecord | null;
  status: FaceCardStatus;
};

/** The Face card's photos, its current photo set, the latest "Try my face" run and the approval. */
export async function loadFaceCard(userId: string): Promise<FaceCardState> {
  const db = getDb();
  const [rows, [settings]] = await Promise.all([
    db.select().from(schema.identityRefs).where(eq(schema.identityRefs.userId, userId)),
    db
      .select({
        approvedSet: schema.identitySettings.faceApprovedSet,
        approvedAt: schema.identitySettings.faceApprovedAt,
        test: schema.identitySettings.faceTest,
      })
      .from(schema.identitySettings)
      .where(eq(schema.identitySettings.userId, userId))
      .limit(1),
  ]);
  const refs = rows.map((ref) => ({ kind: ref.kind, r2Key: ref.r2Key, consentAt: ref.consentAt }));
  const setId = faceSetId(refs);
  const approvedSet = settings?.approvedSet ?? null;
  const test = parseFaceTest(settings?.test);
  return {
    refs,
    setId,
    approvedSet,
    approvedAt: settings?.approvedAt ?? null,
    test,
    status: faceCardStatus({ setId, approvedSet, test }),
  };
}

export async function saveFaceTest(userId: string, test: FaceTestRecord): Promise<void> {
  await getDb()
    .insert(schema.identitySettings)
    .values({ userId, faceTest: test, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.identitySettings.userId, set: { faceTest: test, updatedAt: new Date() } });
}

/** "Looks like me" approves the set; null clears any approval. */
export async function saveFaceApproval(userId: string, setId: string | null): Promise<void> {
  const set = setId
    ? { faceApprovedSet: setId, faceApprovedAt: new Date(), updatedAt: new Date() }
    : { faceApprovedSet: null, faceApprovedAt: null, updatedAt: new Date() };
  await getDb()
    .insert(schema.identitySettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: schema.identitySettings.userId, set });
}

async function syncFaceUsageSetting(userId: string, on: boolean) {
  await updateProductionSettings(userId, { useFaceOnThumbs: on });
}

export function isIdentitySectionKey(value: string): value is IdentitySection {
  return isIdentitySection(value);
}
