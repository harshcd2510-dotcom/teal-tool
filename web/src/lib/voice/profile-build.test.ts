import assert from "node:assert/strict";
import test from "node:test";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { parseVoiceText } from "./parse-text.ts";
import { sha256Hex } from "./hash.ts";

config({ path: fileURLToPath(new URL("../../../.env.local", import.meta.url)) });
config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)) });

const SCRIPT_A = `Okay so here's the thing. Most people think budgeting is about spreadsheets. It's not. It's about one honest number.
Let me show you what I mean. I tracked every rupee for ninety days, and the results kind of shocked me.
Here's the thing though: the big leaks were never the big purchases. They were the tiny daily ones.
So what do we do? We cap them. One number, every week. That's it. Simple, right? And if you slip, you reset on Monday.`;
const SCRIPT_B = `Okay so here's the thing about saving. You don't need a second job. You need a system that runs without you.
I tried every app out there. Most of them made it worse, honestly. Too many buttons, too many alerts, too much guilt.
Here's the thing that finally worked for me: one account for bills, one for fun. That's it. Nothing clever.
Why does it work? Because you stop deciding every day. So try it this month. If it doesn't work, you've lost nothing.`;

test("voice profile build: model enrich, locks survive, failures keep the last profile, empty deletes", { skip: !process.env.DATABASE_URL }, async () => {
  const { getDb, schema } = await import("../db/index.ts");
  const { persistOwnedVoiceTranscript, deleteIdentityVoiceTranscript } = await import("./store.ts");
  const { rebuildVoiceProfile } = await import("./profile-build.ts");
  const { claimVoiceBuild, getVoiceProfileState, saveVoiceProfileEdit, loadVoiceProfileForEngines } = await import("./profile-store.ts");
  const db = getDb();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const [user] = await db.insert(schema.users).values({ email: `voice-profile-${stamp}@teal.test`, name: "Voice P" }).returning();
  const [other] = await db.insert(schema.users).values({ email: `voice-profile-o-${stamp}@teal.test`, name: "Voice O" }).returning();
  const noObjects = { configured: () => false, put: async () => undefined, delete: async () => undefined };

  async function add(userId: string, name: string, text: string) {
    const parsed = parseVoiceText(text);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) throw new Error("parse");
    const bytes = Buffer.from(parsed.parsed.normalizedText);
    const result = await persistOwnedVoiceTranscript(
      {
        userId,
        source: "identity",
        ingest: { filename: name, contentType: "text/plain", format: "text", contentSha256: sha256Hex(bytes), bytes, parsed: parsed.parsed, claims: [] },
      },
      noObjects,
    );
    assert.ok("id" in result);
    return (result as { id: string }).id;
  }

  try {
    const first = await add(user.id, "a.txt", SCRIPT_A);
    await add(user.id, "b.txt", SCRIPT_B);

    let prompts = 0;
    const outcome = await rebuildVoiceProfile(user.id, {
      describe: async () => {
        prompts += 1;
        return {
          summary: "You talk like a friend who has done the maths.",
          tone: "Casual and blunt",
          signaturePhrases: ["Here's the thing", "Invented catchphrase"],
          excerpts: [{ kind: "closing", text: "So try it this month. If it doesn't work, you've lost nothing." }],
        };
      },
    });
    assert.equal(outcome, "ready");
    assert.equal(prompts, 1);
    let state = await getVoiceProfileState(user.id);
    assert.equal(state?.status, "ready");
    assert.equal(state?.profile?.basis, "model");
    assert.deepEqual(state?.profile?.signaturePhrases, ["Here's the thing"]);
    assert.equal(state?.profile?.stats.wordsPerMinute, null, "pasted scripts have no timing");
    assert.equal(await loadVoiceProfileForEngines(other.id), null, "another creator sees nothing");

    // A creator edit survives a rebuild.
    assert.deepEqual(await saveVoiceProfileEdit(user.id, "tone", "Warm, a bit sarcastic"), { ok: true });
    await rebuildVoiceProfile(user.id, { describe: async () => ({ tone: "Formal", humour: "Dry" }) });
    state = await getVoiceProfileState(user.id);
    assert.equal(state?.profile?.tone, "Warm, a bit sarcastic");
    assert.equal(state?.profile?.humour, "Dry");

    // The model failing keeps the last model profile and says so; scripts keep their voice.
    const before = state?.profile;
    assert.equal(await rebuildVoiceProfile(user.id, { describe: async () => { throw new Error("provider down"); } }), "failed");
    state = await getVoiceProfileState(user.id);
    assert.equal(state?.status, "ready");
    assert.deepEqual(state?.profile, before);
    assert.match(state?.error ?? "", /kept your last profile/);

    // No model at all (no key): counts only, locked fields still kept.
    assert.equal(await rebuildVoiceProfile(user.id, { describe: null }), "measured_only");
    state = await getVoiceProfileState(user.id);
    assert.equal(state?.profile?.basis, "measured");
    assert.match(state?.error ?? "", /only count the basics/);
    assert.equal(state?.profile?.tone, "Warm, a bit sarcastic", "locked field still kept");

    // A second build while one runs is refused (no double model spend).
    assert.equal(await claimVoiceBuild(user.id), true);
    assert.equal(await rebuildVoiceProfile(user.id, { describe: null }), "busy");
    await db.update(schema.voiceProfiles).set({ status: "ready" }).where(eq(schema.voiceProfiles.userId, user.id));

    // No evidence left: no profile.
    const rows = await db.select({ id: schema.voiceTranscripts.id }).from(schema.voiceTranscripts).where(eq(schema.voiceTranscripts.userId, user.id));
    for (const row of rows) await deleteIdentityVoiceTranscript({ userId: user.id, transcriptId: row.id }, noObjects);
    assert.ok(rows.some((row) => row.id === first));
    assert.equal(await rebuildVoiceProfile(user.id, { describe: null }), "empty");
    assert.equal(await getVoiceProfileState(user.id), null);
  } finally {
    await db.delete(schema.users).where(eq(schema.users.id, user.id));
    await db.delete(schema.users).where(eq(schema.users.id, other.id));
  }
});
