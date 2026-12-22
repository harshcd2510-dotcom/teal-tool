import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { deriveVoiceClaims } from "./derive-claims.ts";
import { sha256Hex } from "./hash.ts";
import { parseCaptions } from "./parse-captions.ts";
import { deleteIdentityVoiceTranscript, persistOwnedVoiceTranscript, type VoiceObjectStore } from "./store.ts";

const SRT = `1
00:00:00,000 --> 00:00:04,000
Look, if you want better packaging you have to say the promise in the first line?
`;

function memoryStore() {
  const putKeys: string[] = [];
  const deletedKeys: string[] = [];
  const objects: VoiceObjectStore = {
    configured: () => true,
    put: async (key) => {
      putKeys.push(key);
    },
    delete: async (key) => {
      deletedKeys.push(key);
    },
  };
  return { objects, putKeys, deletedKeys };
}

function ingestFromSrt(filename = "mine.srt") {
  const bytes = Buffer.from(SRT, "utf8");
  const parsed = parseCaptions({ filename, bytes });
  if (!parsed.ok) throw new Error(parsed.error);
  return {
    filename,
    contentType: "application/x-subrip" as const,
    format: parsed.parsed.format,
    contentSha256: sha256Hex(bytes),
    bytes,
    parsed: parsed.parsed,
    claims: deriveVoiceClaims(parsed.parsed, { filename, source: "identity" as const }),
  };
}

test("failed voice persist deletes the uploaded original", async () => {
  const { getDb, schema } = await import("../db/index.ts");
  const db = getDb();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const [user] = await db
    .insert(schema.users)
    .values({ email: `voice-r2-${stamp}@teal.test`, name: "Voice R2" })
    .returning();
  assert.ok(user);
  const { objects, putKeys, deletedKeys } = memoryStore();
  try {
    const result = await persistOwnedVoiceTranscript(
      {
        userId: user.id,
        videoId: "missing-video-for-fk",
        source: "project_context",
        ingest: ingestFromSrt(),
      },
      objects,
    );
    assert.ok("error" in result);
    assert.equal(putKeys.length, 1);
    assert.deepEqual(deletedKeys, putKeys);
  } finally {
    await db.delete(schema.users).where(eq(schema.users.id, user.id));
  }
});

test("deleting an identity transcript deletes its stored original", async () => {
  const { getDb, schema } = await import("../db/index.ts");
  const db = getDb();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const [user] = await db
    .insert(schema.users)
    .values({ email: `voice-del-${stamp}@teal.test`, name: "Voice Del" })
    .returning();
  assert.ok(user);
  const { objects, putKeys, deletedKeys } = memoryStore();
  try {
    const saved = await persistOwnedVoiceTranscript(
      {
        userId: user.id,
        source: "identity",
        ingest: ingestFromSrt(),
      },
      objects,
    );
    assert.ok(!("error" in saved));
    const removed = await deleteIdentityVoiceTranscript({ userId: user.id, transcriptId: saved.id }, objects);
    assert.equal(removed.error, undefined);
    assert.equal(putKeys.length, 1);
    assert.deepEqual(deletedKeys, putKeys);
  } finally {
    await db.delete(schema.users).where(eq(schema.users.id, user.id));
  }
});
