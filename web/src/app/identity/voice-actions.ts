"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { acceptTealSuggestion, getIdentityField } from "@/lib/identity/store";
import { isIdentityCard } from "@/lib/identity";
import { llmConfigured } from "@/lib/llm";
import { meteredAction } from "@/lib/metering/session";
import { UsageLimitError } from "@/lib/metering/errors";
import { deriveVoiceClaims } from "@/lib/voice/derive-claims";
import { sha256Hex } from "@/lib/voice/hash";
import { parseVoiceText } from "@/lib/voice/parse-text";
import { isVoiceProfileEditableKey, VOICE_SUGGESTION_FIELDS, type VoiceSuggestionKey } from "@/lib/voice/profile";
import {
  buildLooksStuck,
  getVoiceProfileState,
  hideVoiceExcerpt,
  loadVoiceSources,
  saveVoiceProfileEdit,
  unlockVoiceProfileKey,
} from "@/lib/voice/profile-store";
import { voiceSourceKey } from "@/lib/voice/profile";
import { scheduleVoiceProfileRebuild } from "@/lib/voice/profile-schedule";
import { voicePrompt } from "@/lib/voice/prompt-block";
import { writeVoicePreview } from "@/lib/voice/preview";
import { persistOwnedVoiceTranscript } from "@/lib/voice/store";

export type VoiceProfileActionState = { error?: string; ok?: boolean; message?: string };

/** A rebuild of unchanged evidence is refused this soon after a clean build (it would give the same result). */
const REBUILD_COOLDOWN_MS = 10 * 60_000;

async function requireUserId() {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." } as const;
  if (!process.env.DATABASE_URL) return { error: "Database is not configured." } as const;
  return { userId: session.user.id } as const;
}

function refresh() {
  revalidatePath("/identity");
}

/** A script the creator wrote: pasted text, or a .txt / .md file. Evidence for the voice profile. */
export async function addIdentityVoiceScript(formData: FormData): Promise<VoiceProfileActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;

  const file = formData.get("file");
  let raw = String(formData.get("text") ?? "");
  let filename = String(formData.get("title") ?? "").trim().slice(0, 80);
  if (file instanceof File && file.size > 0) {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".txt") && !lower.endsWith(".md")) return { error: "Use a .txt or .md file, or paste the script." };
    if (file.size > 256 * 1024) return { error: "A script file must be 256 KB or smaller." };
    raw = await file.text();
    filename ||= file.name.slice(0, 80);
  }
  if (!raw.trim()) return { error: "Paste a script you wrote, or choose a .txt file." };
  const parsed = parseVoiceText(raw);
  if (!parsed.ok) return { error: parsed.error };
  filename ||= `Script from ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}`;

  const [channel] = await getDb()
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(eq(schema.channels.userId, authz.userId))
    .limit(1);
  const bytes = Buffer.from(parsed.parsed.normalizedText, "utf8");
  const result = await persistOwnedVoiceTranscript({
    userId: authz.userId,
    channelId: channel?.id ?? null,
    source: "identity",
    ingest: {
      filename,
      contentType: "text/plain",
      format: "text",
      contentSha256: sha256Hex(bytes),
      bytes,
      parsed: parsed.parsed,
      claims: deriveVoiceClaims(parsed.parsed, { filename, source: "identity" }),
    },
  });
  if ("error" in result) return result;
  if (result.duplicate) return { error: "That script is already one of your samples." };
  scheduleVoiceProfileRebuild(authz.userId);
  refresh();
  return { ok: true };
}

export async function rebuildVoiceProfileAction(): Promise<VoiceProfileActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  const [state, sources] = await Promise.all([getVoiceProfileState(authz.userId), loadVoiceSources(authz.userId)]);
  if (sources.length === 0) return { error: "Add captions or a script first." };
  if (state?.status === "building" && !buildLooksStuck(state)) return { ok: true, message: "Already building." };
  const fresh =
    state?.status === "ready" &&
    !state.error &&
    state.sourceKey === voiceSourceKey(sources) &&
    state.builtAt != null &&
    Date.now() - state.builtAt.getTime() < REBUILD_COOLDOWN_MS;
  if (fresh) return { ok: true, message: "Already up to date with your samples." };
  scheduleVoiceProfileRebuild(authz.userId);
  refresh();
  return { ok: true, message: "Rebuilding. This takes about a minute." };
}

export async function editVoiceProfileField(input: { key: string; value: string }): Promise<VoiceProfileActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  if (!isVoiceProfileEditableKey(input.key)) return { error: "Unknown voice field." };
  const result = await saveVoiceProfileEdit(authz.userId, input.key, String(input.value ?? ""));
  if ("error" in result) return result;
  refresh();
  return { ok: true };
}

/** Hands a field back to Teal: the next build rewrites it from the evidence. */
export async function unlockVoiceProfileField(key: string): Promise<VoiceProfileActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  if (!isVoiceProfileEditableKey(key)) return { error: "Unknown voice field." };
  await unlockVoiceProfileKey(authz.userId, key);
  scheduleVoiceProfileRebuild(authz.userId);
  refresh();
  return { ok: true };
}

export async function hideVoiceExcerptAction(id: string): Promise<VoiceProfileActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  await hideVoiceExcerpt(authz.userId, String(id));
  refresh();
  return { ok: true };
}

/** Fills an Identity card field from the profile. Explicit, one field at a time; never over a value the creator set. */
export async function acceptVoiceSuggestion(key: string): Promise<VoiceProfileActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  const field = VOICE_SUGGESTION_FIELDS.find((item) => `${item.card}.${item.key}` === key);
  if (!field || !isIdentityCard(field.card)) return { error: "Unknown suggestion." };
  const state = await getVoiceProfileState(authz.userId);
  const value = state?.profile?.suggestions[key as VoiceSuggestionKey];
  if (!value) return { error: "Teal has no suggestion for that field." };
  const existing = await getIdentityField(authz.userId, field.card, field.key);
  if (existing && (existing.locked || existing.provenance === "creator_set")) {
    return { error: "You already set this field." };
  }
  const result = await acceptTealSuggestion({ userId: authz.userId, card: field.card, key: field.key, value });
  if ("error" in result) return result;
  refresh();
  revalidatePath("/");
  return { ok: true };
}

export type VoicePreviewResult = { error: string } | { plain: string | null; voiced: string | null };

export async function previewVoice(topic: string): Promise<VoicePreviewResult> {
  return meteredAction(() => previewVoiceImpl(topic), (error) => ({ error }));
}

async function previewVoiceImpl(topic: string): Promise<VoicePreviewResult> {
  const authz = await requireUserId();
  if ("error" in authz) return { error: authz.error ?? "Sign in first." };
  const cleaned = String(topic ?? "").trim();
  if (cleaned.length < 3) return { error: "Type a video topic to try." };
  if (!llmConfigured()) return { error: "Writing isn't available right now." };
  const state = await getVoiceProfileState(authz.userId);
  const voice = voicePrompt(state?.profile ?? null);
  if (!voice) return { error: "Your voice profile isn't ready yet." };
  let result: { plain: string | null; voiced: string | null };
  try {
    result = await writeVoicePreview({ topic: cleaned, voice });
  } catch (error) {
    if (error instanceof UsageLimitError) return { error: error.message };
    throw error;
  }
  if (!result.voiced) return { error: "Teal couldn't write the preview. Try again." };
  return result;
}
