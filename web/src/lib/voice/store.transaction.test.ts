import assert from "node:assert/strict";
import test from "node:test";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../db/schema.ts";
import { deriveVoiceClaims } from "./derive-claims.ts";
import { sha256Hex } from "./hash.ts";
import { parseCaptions } from "./parse-captions.ts";
import { VOICE_PARSE_VERSION } from "./types.ts";

config({ path: fileURLToPath(new URL("../../../.env.local", import.meta.url)) });
config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)) });

const SRT = `1
00:00:00,000 --> 00:00:04,000
Look, if you want better packaging you have to say the promise in the first line?

2
00:00:04,000 --> 00:00:09,000
Here's the thing. I remember when this happened on my chess channel last winter.

3
00:00:09,000 --> 00:00:14,000
So first we cut the ramble. Second we keep the hook tight. The point is rhythm, not a forecast.

4
00:00:14,000 --> 00:00:20,000
Anyway let's talk vocabulary: packaging packaging packaging, promise, chess openings, tactic, endgame endgame endgame.
`;

test("voice transcript + claims insert is atomic (claims failure rolls back transcript)", {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const client = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  const db = drizzle(client, { schema });
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  let userId = "";
  try {
    const [user] = await db
      .insert(schema.users)
      .values({ email: `voice-tx-${stamp}@teal.test`, name: "Voice Tx" })
      .returning();
    assert.ok(user);
    userId = user.id;

    const parsed = parseCaptions({ filename: "mine.srt", bytes: SRT });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const claims = deriveVoiceClaims(parsed.parsed, { filename: "mine.srt", source: "identity" });
    const bytes = Buffer.from(SRT, "utf8");
    const transcriptId = crypto.randomUUID();

    let threw = false;
    try {
      await db.transaction(async (tx) => {
        await tx.insert(schema.voiceTranscripts).values({
          id: transcriptId,
          userId: user.id,
          source: "identity",
          format: parsed.parsed.format,
          filename: "mine.srt",
          contentSha256: sha256Hex(bytes),
          cueCount: parsed.parsed.cues.length,
          durationMs: parsed.parsed.durationMs,
          normalizedText: parsed.parsed.normalizedText,
          cuesJson: parsed.parsed.cues,
          parseVersion: VOICE_PARSE_VERSION,
        });
        await tx.insert(schema.voiceClaims).values(
          claims.map((claim) => ({
            userId: user.id,
            transcriptId,
            claimKey: claim.key,
            text: claim.text,
            evidenceJson: claim.evidence,
            parseVersion: VOICE_PARSE_VERSION,
          })),
        );
        // Force rollback after both writes are staged in the transaction.
        throw new Error("forced-rollback");
      });
    } catch (error) {
      threw = true;
      assert.match(String(error), /forced-rollback/);
    }
    assert.equal(threw, true);

    const leftover = await db
      .select({ id: schema.voiceTranscripts.id })
      .from(schema.voiceTranscripts)
      .where(and(eq(schema.voiceTranscripts.id, transcriptId), eq(schema.voiceTranscripts.userId, user.id)));
    assert.equal(leftover.length, 0);

    const leftoverClaims = await db
      .select({ id: schema.voiceClaims.id })
      .from(schema.voiceClaims)
      .where(eq(schema.voiceClaims.transcriptId, transcriptId));
    assert.equal(leftoverClaims.length, 0);
  } finally {
    if (userId) await db.delete(schema.users).where(eq(schema.users.id, userId));
    await client.end({ timeout: 5 });
  }
});
