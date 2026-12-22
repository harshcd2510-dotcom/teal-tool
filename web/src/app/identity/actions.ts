"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import {
  isIdentityCard,
  isIdentityOverrideMode,
  isIdentitySection,
  type IdentityCard,
  type IdentityOverrideMode,
} from "@/lib/identity";
import {
  lockIdentityField,
  parseSettingsPatch,
  saveIdentityField,
  saveIdentitySettings,
  saveVideoIdentityOverride,
} from "@/lib/identity/store";
import { deriveVoiceClaims } from "@/lib/voice/derive-claims";
import { sha256Hex } from "@/lib/voice/hash";
import { parseCaptions } from "@/lib/voice/parse-captions";
import { deleteIdentityVoiceTranscript, persistOwnedVoiceTranscript } from "@/lib/voice/store";
import { MAX_VOICE_BYTES } from "@/lib/voice/types";
import { scheduleVoiceProfileRebuild } from "@/lib/voice/profile-schedule";
import { removeLibraryThumbnailStyleReference } from "@/lib/reference-library/promote-identity";

export type VoiceActionState = { error?: string; ok?: boolean };
export type IdentityActionState = { error?: string; ok?: boolean };

async function requireUserId() {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." } as const;
  if (!process.env.DATABASE_URL) return { error: "Database is not configured." } as const;
  return { userId: session.user.id } as const;
}

function refreshIdentity() {
  revalidatePath("/identity");
  revalidatePath("/settings");
  revalidatePath("/");
  revalidatePath("/videos", "layout");
  revalidatePath("/work");
}

export async function saveIdentityFieldAction(input: {
  card: string;
  key: string;
  value: string;
}): Promise<IdentityActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  if (!isIdentityCard(input.card)) return { error: "Unknown Identity card." };
  const result = await saveIdentityField({
    userId: authz.userId,
    card: input.card,
    key: input.key,
    value: input.value,
  });
  if ("error" in result) return result;
  refreshIdentity();
  return { ok: true };
}

export async function lockIdentityFieldAction(input: {
  card: string;
  key: string;
  locked: boolean;
}): Promise<IdentityActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  if (!isIdentityCard(input.card)) return { error: "Unknown Identity card." };
  const result = await lockIdentityField({
    userId: authz.userId,
    card: input.card as IdentityCard,
    key: input.key,
    locked: input.locked,
  });
  if ("error" in result) return result;
  refreshIdentity();
  return { ok: true };
}

export async function saveIdentitySettingsAction(
  patch: Record<string, unknown>,
): Promise<IdentityActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  await saveIdentitySettings(authz.userId, parseSettingsPatch(patch));
  refreshIdentity();
  return { ok: true };
}

export async function saveVideoIdentityOverrideAction(input: {
  videoId: string;
  section: string;
  mode: string;
}): Promise<IdentityActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  const videoId = input.videoId.trim();
  if (!videoId) return { error: "Missing Video." };
  if (!isIdentitySection(input.section) || !isIdentityOverrideMode(input.mode)) {
    return { error: "Unknown Identity override." };
  }
  const db = getDb();
  const [row] = await db
    .select({ id: schema.videos.id, userId: schema.videos.userId })
    .from(schema.videos)
    .where(eq(schema.videos.id, videoId))
    .limit(1);
  if (!row || row.userId !== authz.userId) return { error: "Video not found." };
  await saveVideoIdentityOverride(videoId, { [input.section]: input.mode as IdentityOverrideMode });
  revalidatePath(`/videos/${videoId}`);
  return { ok: true };
}

export async function uploadIdentityTranscript(formData: FormData): Promise<VoiceActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose a .srt or .vtt caption file." };
  }
  if (file.size > MAX_VOICE_BYTES) return { error: "Caption file must be 5 MB or smaller." };
  const lower = file.name.toLowerCase();
  if (!lower.endsWith(".srt") && !lower.endsWith(".vtt")) {
    return { error: "Use .srt or .vtt exported from YouTube Studio → Subtitles. We do not scrape YouTube." };
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const parsed = parseCaptions({ filename: file.name, bytes });
  if (!parsed.ok) return { error: parsed.error };

  const claims = deriveVoiceClaims(parsed.parsed, { filename: file.name, source: "identity" });
  const db = getDb();
  const [channel] = await db
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(eq(schema.channels.userId, authz.userId))
    .limit(1);

  const result = await persistOwnedVoiceTranscript({
    userId: authz.userId,
    channelId: channel?.id ?? null,
    source: "identity",
    ingest: {
      filename: file.name,
      contentType: file.type || (lower.endsWith(".vtt") ? "text/vtt" : "application/x-subrip"),
      format: parsed.parsed.format,
      contentSha256: sha256Hex(bytes),
      bytes,
      parsed: parsed.parsed,
      claims,
    },
  });
  if ("error" in result) return result;
  if (result.duplicate) return { error: "Those captions are already one of your samples." };

  scheduleVoiceProfileRebuild(authz.userId);
  refreshIdentity();
  return { ok: true };
}

export async function removeIdentityTranscript(transcriptId: string): Promise<VoiceActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  const result = await deleteIdentityVoiceTranscript({ userId: authz.userId, transcriptId });
  if (result.error) return result;
  scheduleVoiceProfileRebuild(authz.userId);
  refreshIdentity();
  return { ok: true };
}

export async function removeThumbnailStyleReferenceAction(youtubeId: string): Promise<IdentityActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  const result = await removeLibraryThumbnailStyleReference({ userId: authz.userId, youtubeId });
  if ("error" in result) return result;
  refreshIdentity();
  return { ok: true };
}
