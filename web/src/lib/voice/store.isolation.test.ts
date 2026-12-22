import assert from "node:assert/strict";
import test from "node:test";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { deriveVoiceClaims } from "./derive-claims.ts";
import { sha256Hex } from "./hash.ts";
import { parseCaptions } from "./parse-captions.ts";
import { deleteIdentityVoiceTranscript, listIdentityVoice, persistOwnedVoiceTranscript } from "./store.ts";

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

test("TV7 identity transcripts do not leak across users", { skip: !process.env.DATABASE_URL }, async () => {
  const { getDb, schema } = await import("../db/index.ts");
  const db = getDb();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const [userA] = await db
    .insert(schema.users)
    .values({ email: `voice-a-${stamp}@teal.test`, name: "Voice A" })
    .returning();
  const [userB] = await db
    .insert(schema.users)
    .values({ email: `voice-b-${stamp}@teal.test`, name: "Voice B" })
    .returning();
  assert.ok(userA && userB);

  try {
    const parsed = parseCaptions({ filename: "mine.srt", bytes: SRT });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const claims = deriveVoiceClaims(parsed.parsed, { filename: "mine.srt", source: "identity" });
    const bytes = Buffer.from(SRT, "utf8");
    const saved = await persistOwnedVoiceTranscript({
      userId: userA.id,
      source: "identity",
      ingest: {
        filename: "mine.srt",
        contentType: "application/x-subrip",
        format: parsed.parsed.format,
        contentSha256: sha256Hex(bytes),
        bytes,
        parsed: parsed.parsed,
        claims,
      },
    });
    assert.ok(!("error" in saved));

    const aList = await listIdentityVoice(userA.id);
    const bList = await listIdentityVoice(userB.id);
    assert.equal(aList.length, 1);
    assert.equal(bList.length, 0);
    assert.ok(aList[0]?.claims.length);

    const stolen = await deleteIdentityVoiceTranscript({ userId: userB.id, transcriptId: aList[0]!.id });
    assert.equal(stolen.error, "Transcript not found.");
    const stillA = await listIdentityVoice(userA.id);
    assert.equal(stillA.length, 1);
  } finally {
    await db.delete(schema.users).where(eq(schema.users.id, userA.id));
    await db.delete(schema.users).where(eq(schema.users.id, userB.id));
    const { endDb } = await import("../db/index.ts");
    await endDb();
  }
});
