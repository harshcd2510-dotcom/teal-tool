import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import { deriveVoiceClaims } from "../voice/derive-claims.ts";
import { sha256Hex } from "../voice/hash.ts";
import { parseCaptions } from "../voice/parse-captions.ts";
import { persistOwnedVoiceTranscript } from "../voice/store.ts";
import { syncVerifiedLessons } from "../brain/lessons.ts";
import {
  acceptTealSuggestion,
  applyChoiceReadToIdentity,
  applyLessonToIdentity,
  getIdentityField,
  getIdentitySettings,
  getVideoIdentityOverride,
  listIdentityFields,
  loadIdentityForUser,
  lockIdentityField,
  saveIdentityField,
  saveIdentitySettings,
  saveVideoIdentityOverride,
  seedYoutubeDerivedField,
} from "./store.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
config({ path: join(root, ".env.local") });
config({ path: join(root, ".env") });
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgres://teal:teal@localhost:5432/teal";
}

let sqlClient: ReturnType<typeof postgres> | null = null;
let db: ReturnType<typeof drizzle<typeof schema>>;
let dbSkipReason: string | null = null;
const userIds: string[] = [];

const REQUIRED_TABLES = ["identity_settings", "identity_fields", "video_identity_overrides"] as const;

function isUnreachablePostgres(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const message = "message" in error ? String(error.message) : "";
  return (
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "EPIPE" ||
    /connect(ion)? (econnrefused|refused|timed out|timeout)/i.test(message) ||
    /getaddrinfo/i.test(message)
  );
}

function skipUnlessStoreReady(t: TestContext): boolean {
  if (dbSkipReason) {
    t.skip(dbSkipReason);
    return false;
  }
  return true;
}

async function seedUser(label: string) {
  const id = crypto.randomUUID();
  const email = `id-${label}-${id.slice(0, 8)}@teal.test`;
  await db.insert(schema.users).values({ id, email, name: label });
  userIds.push(id);
  return id;
}

async function seedChannel(userId: string, title = "Chess Lab") {
  const [channel] = await db
    .insert(schema.channels)
    .values({
      userId,
      youtubeChannelId: `yt-${userId}`,
      title,
    })
    .returning();
  assert.ok(channel);
  return channel;
}

async function seedVideo(userId: string, channelId: string, topic: string) {
  const [video] = await db
    .insert(schema.videos)
    .values({ userId, channelId, topicInput: topic, kind: "next" })
    .returning({ id: schema.videos.id });
  assert.ok(video);
  return video.id;
}

before(async () => {
  try {
    sqlClient = postgres(process.env.DATABASE_URL!, { max: 4, prepare: false });
    db = drizzle(sqlClient, { schema });
    const tables = await sqlClient<{ name: string }[]>`
      select tablename as name from pg_tables where schemaname = 'public'
    `;
    const names = new Set(tables.map((row) => row.name));
    const missing = REQUIRED_TABLES.filter((name) => !names.has(name));
    if (missing.length > 0) {
      dbSkipReason = `Identity tables missing (${missing.join(", ")}). Run npm run db:migrate.`;
    }
  } catch (error) {
    dbSkipReason = isUnreachablePostgres(error)
      ? "Postgres unreachable"
      : `Identity store setup failed: ${error instanceof Error ? error.message : String(error)}`;
  }
});

after(async () => {
  if (sqlClient && userIds.length > 0) {
    for (const id of userIds) {
      await db.delete(schema.users).where(eq(schema.users.id, id));
    }
  }
  if (sqlClient) await sqlClient.end({ timeout: 5 });
  const { endDb } = await import("../db/index.ts");
  await endDb();
});

test("ID1 save Channel core_promise persists after reload", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("id1");
  const saved = await saveIdentityField({
    userId,
    card: "channel",
    key: "core_promise",
    value: "Teach one chess pattern cleanly",
  });
  assert.equal(saved.ok, true);
  const again = await getIdentityField(userId, "channel", "core_promise");
  assert.equal(again?.value, "Teach one chess pattern cleanly");
  assert.equal(again?.provenance, "creator_set");
});

test("ID2 locked field refuses Teal-derived overwrite", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("id2");
  await saveIdentityField({ userId, card: "channel", key: "audience", value: "Improving club players" });
  const locked = await lockIdentityField({ userId, card: "channel", key: "audience", locked: true });
  assert.equal(locked.ok, true);
  const refused = await acceptTealSuggestion({
    userId,
    card: "channel",
    key: "audience",
    value: "Beginners who click orange thumbnails",
  });
  assert.ok("error" in refused);
  const again = await getIdentityField(userId, "channel", "audience");
  assert.equal(again?.value, "Improving club players");
  assert.equal(again?.locked, true);
});

test("ID3 provenance: creator_set, youtube_derived title, accepted teal_derived", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("id3");
  await saveIdentityField({ userId, card: "channel", key: "topic", value: "Chess improvement" });
  const creator = await getIdentityField(userId, "channel", "topic");
  assert.equal(creator?.provenance, "creator_set");

  const seeded = await seedYoutubeDerivedField({
    userId,
    card: "channel",
    key: "title",
    value: "Chess Lab",
  });
  assert.equal(seeded.ok, true);
  const title = await getIdentityField(userId, "channel", "title");
  assert.equal(title?.provenance, "youtube_derived");
  assert.equal(title?.value, "Chess Lab");

  const ctr = await seedYoutubeDerivedField({
    userId,
    card: "channel",
    key: "browse_ctr",
    value: 4.2,
  });
  assert.ok("error" in ctr);
  assert.equal(await getIdentityField(userId, "channel", "browse_ctr"), null);

  const accepted = await acceptTealSuggestion({
    userId,
    card: "creative_script",
    key: "hook_style",
    value: "Promise the mistake, then the fix",
  });
  assert.equal(accepted.ok, true);
  const hookField = await getIdentityField(userId, "creative_script", "hook_style");
  assert.equal(hookField?.provenance, "teal_derived");
});

test("ID7 per-video override: A force-off Thumbnail, B inherits ON", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("id7");
  const channel = await seedChannel(userId);
  await saveIdentityField({
    userId,
    card: "creative_thumb",
    key: "text_amount",
    value: "few words",
  });
  const videoA = await seedVideo(userId, channel.id, "Video A override");
  const videoB = await seedVideo(userId, channel.id, "Video B inherit");
  await saveVideoIdentityOverride(videoA, { thumb: "force_off" });
  const a = await loadIdentityForUser({ userId, videoId: videoA });
  const b = await loadIdentityForUser({ userId, videoId: videoB });
  assert.ok(!a.cards?.some((item) => item.card === "creative_thumb"));
  assert.ok(b.cards?.some((item) => item.key === "text_amount"));
  const reloaded = await getVideoIdentityOverride(videoA);
  assert.equal(reloaded.thumb, "force_off");
});

test("ID8 lessons cannot write identity_fields", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("id8");
  const channel = await seedChannel(userId);
  await saveIdentityField({ userId, card: "channel", key: "core_promise", value: "Stay human" });
  await syncVerifiedLessons(
    channel.id,
    { learningVideoN: 20, reachImpressions: 50000, browseCtrMedian: 6.1 },
    { holdMedian: 48 },
  );
  assert.throws(() => applyLessonToIdentity());
  assert.throws(() => applyChoiceReadToIdentity());
  const fields = await listIdentityFields(userId);
  assert.equal(fields.length, 1);
  assert.equal(fields[0]?.key, "core_promise");
  assert.ok(fields.every((item) => item.key !== "browse_ctr"));
});

test("ID9 tenant: user A cannot read or write user B fields", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userA = await seedUser("id9a");
  const userB = await seedUser("id9b");
  await saveIdentityField({ userId: userA, card: "channel", key: "audience", value: "A only" });
  const bRead = await listIdentityFields(userB);
  assert.equal(bRead.length, 0);
  const bField = await getIdentityField(userB, "channel", "audience");
  assert.equal(bField, null);
  await saveIdentityField({ userId: userB, card: "channel", key: "audience", value: "B own" });
  const aField = await getIdentityField(userA, "channel", "audience");
  assert.equal(aField?.value, "A only");
});

test("ID11 Voice profile persists separately from transcript evidence", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("id11");
  await saveIdentityField({
    userId,
    card: "creative_voice",
    key: "filler_policy",
    value: "Do not copy accidental filler",
  });
  const srt = `1
00:00:00,000 --> 00:00:03,000
Um um um look, packaging packaging packaging.

2
00:00:03,000 --> 00:00:07,000
Anyway anyway here's the thing about chess openings.
`;
  const parsed = parseCaptions({ filename: "voice.srt", bytes: srt });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const claims = deriveVoiceClaims(parsed.parsed, { filename: "voice.srt", source: "identity" });
  const bytes = Buffer.from(srt, "utf8");
  await persistOwnedVoiceTranscript({
    userId,
    source: "identity",
    ingest: {
      filename: "voice.srt",
      contentType: "application/x-subrip",
      format: parsed.parsed.format,
      contentSha256: sha256Hex(bytes),
      bytes,
      parsed: parsed.parsed,
      claims,
    },
  });
  const profile = await getIdentityField(userId, "creative_voice", "filler_policy");
  assert.equal(profile?.value, "Do not copy accidental filler");
  const dumped = await listIdentityFields(userId, "creative_voice");
  assert.ok(!dumped.some((row) => String(row.value).toLowerCase().includes("um um um")));
});

test("ID12 Home Identity control changes next Produce assembly", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("id12");
  await saveIdentityField({
    userId,
    card: "channel",
    key: "core_promise",
    value: "Teach one chess pattern cleanly",
  });
  await saveIdentitySettings(userId, { globalOn: false });
  const off = await loadIdentityForUser({ userId });
  assert.equal(off.enabled?.global, false);
  assert.equal(off.cards?.length ?? 0, 0);
  await saveIdentitySettings(userId, { globalOn: true });
  const on = await loadIdentityForUser({ userId });
  assert.ok(on.cards?.some((item) => item.key === "core_promise"));
  const settings = await getIdentitySettings(userId);
  assert.equal(settings.globalOn, true);
});

test("ID13 Identity persists on user_id with no channels row", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("id13");
  const saved = await saveIdentityField({
    userId,
    card: "channel",
    key: "core_promise",
    value: "Day-one Identity without YouTube",
  });
  assert.equal(saved.ok, true);
  const channels = await db.select().from(schema.channels).where(eq(schema.channels.userId, userId));
  assert.equal(channels.length, 0);
  const again = await getIdentityField(userId, "channel", "core_promise");
  assert.equal(again?.value, "Day-one Identity without YouTube");
  const identity = await loadIdentityForUser({ userId });
  assert.ok(identity.cards?.some((item) => item.value === "Day-one Identity without YouTube"));
});

test("concurrent settings patches preserve both independent changes", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("settings-race");
  await saveIdentitySettings(userId, {});
  let writes: Promise<unknown>[] = [];
  await sqlClient!.begin(async (tx) => {
    await tx`select * from identity_settings where user_id = ${userId} for update`;
    writes = [saveIdentitySettings(userId, { creatorOn: false }), saveIdentitySettings(userId, { voiceOn: false })];
    await waitForBlockedFieldWrite("identity_settings", 2);
  });
  await Promise.all(writes);
  const settings = await getIdentitySettings(userId);
  assert.equal(settings.creatorOn, false);
  assert.equal(settings.voiceOn, false);
});

test("concurrent Video patches preserve both independent changes", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("override-race");
  const channel = await seedChannel(userId);
  const videoId = await seedVideo(userId, channel.id, "Concurrent override");
  await saveVideoIdentityOverride(videoId, {});
  await Promise.all([
    saveVideoIdentityOverride(videoId, { thumb: "force_off" }),
    saveVideoIdentityOverride(videoId, { voice: "force_off" }),
  ]);
  const override = await getVideoIdentityOverride(videoId);
  assert.equal(override.thumb, "force_off");
  assert.equal(override.voice, "force_off");
});

async function waitForBlockedFieldWrite(table = "identity_fields", count = 1) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const rows = await sqlClient!`select pid from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like ${`%${table}%`}`;
    if (rows.length >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("Expected the competing Identity write to block on the held row lock");
}

test("YouTube seed cannot overwrite a creator edit committed after its read", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("seed-race");
  await seedYoutubeDerivedField({ userId, card: "channel", key: "title", value: "Old YouTube title" });
  let seed: Promise<unknown> | undefined;
  await sqlClient!.begin(async (tx) => {
    await tx`update identity_fields set value_json = '"Creator title"'::jsonb, provenance = 'creator_set', locked = true where user_id = ${userId}`;
    seed = seedYoutubeDerivedField({ userId, card: "channel", key: "title", value: "New YouTube title" });
    await waitForBlockedFieldWrite();
  });
  await seed;
  const field = await getIdentityField(userId, "channel", "title");
  assert.equal(field?.value, "Creator title");
  assert.equal(field?.provenance, "creator_set");
  assert.equal(field?.locked, true);
});

test("Teal suggestion cannot delete a field locked after its read", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("delete-race");
  await saveIdentityField({ userId, card: "channel", key: "audience", value: "Keep this" });
  let removal: Promise<unknown> | undefined;
  await sqlClient!.begin(async (tx) => {
    await tx`update identity_fields set locked = true where user_id = ${userId}`;
    removal = acceptTealSuggestion({ userId, card: "channel", key: "audience", value: "" });
    await waitForBlockedFieldWrite();
  });
  await removal;
  assert.equal((await getIdentityField(userId, "channel", "audience"))?.value, "Keep this");
});
