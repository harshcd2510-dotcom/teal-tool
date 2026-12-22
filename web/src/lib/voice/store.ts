/**
 * Agent 4 owns TEAL-native choice events.
 * Natural later hints (do not emit here): voice_transcript_uploaded, voice_claims_derived.
 */
import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "../db/index.ts";
import { deleteObject, putObject, r2Configured } from "../r2.ts";
import type { IntelligenceClaim } from "../intelligence/types.ts";
import { deriveVoiceClaims, pickEngineVoiceClaims, toIntelligenceClaims } from "./derive-claims.ts";
import {
  MAX_IDENTITY_VOICE_TRANSCRIPTS,
  VOICE_PARSE_VERSION,
  type VoiceClaimDraft,
  type VoiceIngestPayload,
  type VoiceSource,
} from "./types.ts";
import { safeErrorDetail } from "../log/safe-error.ts";

export type StoredVoiceTranscript = {
  id: string;
  filename: string;
  format: "srt" | "vtt" | "text";
  source: VoiceSource;
  cueCount: number;
  durationMs: number;
  createdAt: Date;
  claims: Array<{ claimKey: string; text: string; evidence: string[] }>;
};

function claimsFromRow(
  rows: Array<{ transcriptId: string; claimKey: string; text: string; evidenceJson: string[] | null }>,
  transcriptId: string,
): StoredVoiceTranscript["claims"] {
  return rows
    .filter((row) => row.transcriptId === transcriptId)
    .map((row) => ({
      claimKey: row.claimKey,
      text: row.text,
      evidence: Array.isArray(row.evidenceJson) ? row.evidenceJson : [],
    }));
}

export async function listIdentityVoice(userId: string): Promise<StoredVoiceTranscript[]> {
  const db = getDb();
  const transcripts = await db
    .select()
    .from(schema.voiceTranscripts)
    .where(and(eq(schema.voiceTranscripts.userId, userId), eq(schema.voiceTranscripts.source, "identity")))
    .orderBy(desc(schema.voiceTranscripts.createdAt));
  if (transcripts.length === 0) return [];
  const claims = await db
    .select()
    .from(schema.voiceClaims)
    .where(eq(schema.voiceClaims.userId, userId));
  return transcripts.map((row) => ({
    id: row.id,
    filename: row.filename,
    format: row.format,
    source: row.source,
    cueCount: row.cueCount,
    durationMs: row.durationMs,
    createdAt: row.createdAt,
    claims: claimsFromRow(claims, row.id),
  }));
}

export async function loadIdentityVoiceClaims(input: {
  userId: string;
  channelId?: string | null;
}): Promise<IntelligenceClaim[]> {
  const listed = await listIdentityVoice(input.userId);
  const drafts = pickEngineVoiceClaims(
    listed.map((row) =>
      row.claims.map((c) => ({
        key: c.claimKey as VoiceClaimDraft["key"],
        text: c.text,
        evidence: c.evidence,
      })),
    ),
  );
  return toIntelligenceClaims({
    drafts,
    scope: "identity",
    userId: input.userId,
    sourceIds: listed.map((row) => row.id),
  });
}

export type VoiceObjectStore = {
  configured: () => boolean;
  put: (key: string, body: Buffer | Uint8Array, contentType: string) => Promise<void>;
  delete: (key: string) => Promise<void>;
};

function defaultVoiceObjectStore(): VoiceObjectStore {
  return {
    configured: r2Configured,
    put: putObject,
    delete: deleteObject,
  };
}

async function deleteVoiceObject(store: VoiceObjectStore, key: string | null) {
  if (!key || !store.configured()) return;
  try {
    await store.delete(key);
  } catch (error) {
    console.error("Failed to delete voice original", safeErrorDetail(error));
  }
}

export async function persistOwnedVoiceTranscript(
  input: {
    userId: string;
    channelId?: string | null;
    videoId?: string | null;
    source: VoiceSource;
    ingest: VoiceIngestPayload;
  },
  objects: VoiceObjectStore = defaultVoiceObjectStore(),
): Promise<{ id: string; duplicate?: boolean } | { error: string }> {
  if (!input.userId) return { error: "Missing user." };
  if (input.source === "project_context" && !input.videoId) {
    return { error: "Project captions need a Video." };
  }

  const db = getDb();
  if (input.source === "identity") {
    const existing = await db
      .select({ id: schema.voiceTranscripts.id })
      .from(schema.voiceTranscripts)
      .where(
        and(
          eq(schema.voiceTranscripts.userId, input.userId),
          eq(schema.voiceTranscripts.source, "identity"),
          eq(schema.voiceTranscripts.contentSha256, input.ingest.contentSha256),
        ),
      )
      .limit(1);
    if (existing[0]) return { id: existing[0].id, duplicate: true };

    const countRows = await db
      .select({ id: schema.voiceTranscripts.id })
      .from(schema.voiceTranscripts)
      .where(and(eq(schema.voiceTranscripts.userId, input.userId), eq(schema.voiceTranscripts.source, "identity")));
    if (countRows.length >= MAX_IDENTITY_VOICE_TRANSCRIPTS) {
      return { error: `Identity holds up to ${MAX_IDENTITY_VOICE_TRANSCRIPTS} owned transcripts. Remove one first.` };
    }
  }

  if (input.source === "project_context" && input.videoId) {
    const existing = await db
      .select({ id: schema.voiceTranscripts.id })
      .from(schema.voiceTranscripts)
      .where(
        and(
          eq(schema.voiceTranscripts.userId, input.userId),
          eq(schema.voiceTranscripts.videoId, input.videoId),
          eq(schema.voiceTranscripts.contentSha256, input.ingest.contentSha256),
        ),
      )
      .limit(1);
    if (existing[0]) return { id: existing[0].id, duplicate: true };
  }

  const id = crypto.randomUUID();
  let r2Key: string | null = null;
  if (objects.configured()) {
    const safeName = input.ingest.filename.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80);
    r2Key = `voice/${input.userId}/${id}/${safeName}`;
    try {
      await objects.put(r2Key, input.ingest.bytes, input.ingest.contentType);
    } catch (error) {
      console.error("Voice original bytes were not stored in object storage", safeErrorDetail(error));
      r2Key = null;
    }
  }

  const claims =
    input.ingest.claims.length > 0
      ? input.ingest.claims
      : deriveVoiceClaims(input.ingest.parsed, {
          filename: input.ingest.filename,
          source: input.source,
        });

  // Transcript + claims are one write. Partial failure must not leave an orphan row.
  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.voiceTranscripts).values({
        id,
        userId: input.userId,
        channelId: input.channelId ?? null,
        videoId: input.source === "project_context" ? input.videoId ?? null : null,
        source: input.source,
        format: input.ingest.format,
        filename: input.ingest.filename,
        contentSha256: input.ingest.contentSha256,
        r2Key,
        cueCount: input.ingest.parsed.cues.length,
        durationMs: input.ingest.parsed.durationMs,
        normalizedText: input.ingest.parsed.normalizedText,
        cuesJson: input.ingest.parsed.cues,
        parseVersion: VOICE_PARSE_VERSION,
      });

      if (claims.length > 0) {
        await tx.insert(schema.voiceClaims).values(
          claims.map((claim) => ({
            userId: input.userId,
            channelId: input.channelId ?? null,
            videoId: input.source === "project_context" ? input.videoId ?? null : null,
            transcriptId: id,
            claimKey: claim.key,
            text: claim.text,
            evidenceJson: claim.evidence,
            parseVersion: VOICE_PARSE_VERSION,
          })),
        );
      }
    });
  } catch (error) {
    // Unique hash race: another concurrent upload of the same file won.
    const existingAfterRace =
      input.source === "identity"
        ? await db
            .select({ id: schema.voiceTranscripts.id })
            .from(schema.voiceTranscripts)
            .where(
              and(
                eq(schema.voiceTranscripts.userId, input.userId),
                eq(schema.voiceTranscripts.source, "identity"),
                eq(schema.voiceTranscripts.contentSha256, input.ingest.contentSha256),
              ),
            )
            .limit(1)
        : input.videoId
          ? await db
              .select({ id: schema.voiceTranscripts.id })
              .from(schema.voiceTranscripts)
              .where(
                and(
                  eq(schema.voiceTranscripts.userId, input.userId),
                  eq(schema.voiceTranscripts.videoId, input.videoId),
                  eq(schema.voiceTranscripts.contentSha256, input.ingest.contentSha256),
                ),
              )
              .limit(1)
          : [];
    if (existingAfterRace[0]) {
      await deleteVoiceObject(objects, r2Key);
      return { id: existingAfterRace[0].id, duplicate: true };
    }
    console.error("Voice transcript persist failed", safeErrorDetail(error));
    await deleteVoiceObject(objects, r2Key);
    return { error: "Could not store voice evidence. Retry the upload." };
  }

  return { id };
}

export async function persistProjectVoiceIngests(input: {
  userId: string;
  channelId?: string | null;
  videoId: string;
  ingests: VoiceIngestPayload[];
}): Promise<void> {
  for (const ingest of input.ingests) {
    const result = await persistOwnedVoiceTranscript({
      userId: input.userId,
      channelId: input.channelId,
      videoId: input.videoId,
      source: "project_context",
      ingest,
    });
    if ("error" in result) {
      console.error("Project voice persist skipped", result.error);
    }
  }
}

export async function deleteIdentityVoiceTranscript(
  input: {
    userId: string;
    transcriptId: string;
  },
  objects: VoiceObjectStore = defaultVoiceObjectStore(),
): Promise<{ error?: string }> {
  const db = getDb();
  const [row] = await db
    .select({
      id: schema.voiceTranscripts.id,
      source: schema.voiceTranscripts.source,
      r2Key: schema.voiceTranscripts.r2Key,
    })
    .from(schema.voiceTranscripts)
    .where(
      and(
        eq(schema.voiceTranscripts.id, input.transcriptId),
        eq(schema.voiceTranscripts.userId, input.userId),
        eq(schema.voiceTranscripts.source, "identity"),
      ),
    )
    .limit(1);
  if (!row) return { error: "Transcript not found." };
  await db.delete(schema.voiceTranscripts).where(eq(schema.voiceTranscripts.id, row.id));
  await deleteVoiceObject(objects, row.r2Key);
  return {};
}
