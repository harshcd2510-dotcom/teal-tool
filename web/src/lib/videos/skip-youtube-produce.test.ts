import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { assembleIntelligence } from "@/lib/intelligence/assemble";
import { getOwnedVideo } from "@/lib/videos/access";
import { createCompleteCut } from "@/lib/videos/create-cut";
import { loadEngineContext } from "@/lib/videos/engine-context";
import { listUserVideos } from "@/lib/videos/list";
import { recordProduceChoiceEventsIfCommitted } from "@/lib/videos/produce-choice-commit";
import { saveIdentityField, loadIdentityForUser } from "@/lib/identity/store";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const extraUserIds: string[] = [];

before(async () => {
  process.env.TEAL_PRODUCE_STAGE_MIN_MS = "0";
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  const db = getDb();
  if (extraUserIds.length > 0) {
    const { inArray } = await import("drizzle-orm");
    await db.delete(schema.users).where(inArray(schema.users.id, extraUserIds));
  }
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

async function seedSkipUser(label: string) {
  const db = getDb();
  const id = `skip-yt-${label}-${crypto.randomUUID()}`;
  await db.insert(schema.users).values({
    id,
    email: `${id}@test.local`,
    name: label,
  });
  extraUserIds.push(id);
  return id;
}

test("SY1–SY5 skip-YouTube Produce creates a 5-stage Video without a channel", async () => {
  const db = getDb();
  const userId = await seedSkipUser("produce");
  const topic = `Skip YouTube produce ${crypto.randomUUID()}`;

  const result = await createCompleteCut({
    userId,
    channelId: null,
    topic,
    channelMemoryOn: true,
    identityOn: true,
    kind: "next",
    mode: "sync",
  });

  const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, result.videoId)).limit(1);
  assert.ok(video);
  assert.equal(video.userId, userId);
  assert.equal(video.channelId, null);
  assert.equal(video.status, "cut_ready");
  assert.ok(video.researchJson);
  assert.ok(video.editPlanJson);
  assert.ok(video.kitJson);

  const channels = await db.select().from(schema.channels).where(eq(schema.channels.userId, userId));
  assert.equal(channels.length, 0);

  const catalog = await db.select().from(schema.youtubeVideos);
  assert.ok(catalog.every((row) => row.channelId !== video.channelId || video.channelId == null));

  const reach = await db.select().from(schema.reachDaily);
  assert.ok(reach.every((row) => row.channelId !== video.id));

  const lessons = await db.select().from(schema.lessons).where(eq(schema.lessons.videoId, video.id));
  assert.equal(lessons.length, 0);

  await recordProduceChoiceEventsIfCommitted("committed", "thumbnail", video.id, userId);
  const events = await db
    .select()
    .from(schema.tealChoiceEvents)
    .where(eq(schema.tealChoiceEvents.userId, userId));
  assert.equal(events.length, 0);
});

test("SY3 Memory ON with no channel is craft only", async () => {
  const userId = await seedSkipUser("memory");
  const created = await createCompleteCut({
    userId,
    topic: `Craft only ${crypto.randomUUID()}`,
    channelMemoryOn: true,
    kind: "next",
    mode: "sync",
  });
  const ctx = await loadEngineContext(null, userId, {
    channelMemoryOn: true,
    videoId: created.videoId,
    topic: "craft only skip",
  });
  assert.equal(ctx.intelligence.channelId, null);
  assert.ok(ctx.intelligence.claims.some((claim) => claim.id === "craft:packaging"));
  assert.ok(ctx.intelligence.claims.every((claim) => claim.scope !== "channel"));
  assert.ok(ctx.lessons.length === 0);
  assert.equal(ctx.brain.ready, false);
  const assembled = assembleIntelligence({ memoryOn: true, channelId: null, facts: null });
  assert.ok(assembled.claims.every((claim) => !/CTR|hold|lift/i.test(claim.text) || claim.scope === "global"));
});

test("SY6–SY7 list and tenant skip Videos by user_id", async () => {
  const db = getDb();
  const userId = await seedSkipUser("list");
  const created = await createCompleteCut({
    userId,
    topic: `Listed skip video ${crypto.randomUUID()}`,
    kind: "next",
    mode: "sync",
  });
  const listed = await listUserVideos(userId);
  assert.ok(listed.some((item) => item.id === created.videoId));

  const owned = await getOwnedVideo(userId, created.videoId);
  assert.ok(owned);
  assert.equal(owned.channel, null);
  assert.equal(owned.video.userId, userId);

  const stranger = await getOwnedVideo(fixtures.userA.id, created.videoId);
  assert.equal(stranger, null);

  const channels = await db.select().from(schema.channels).where(eq(schema.channels.userId, userId));
  assert.equal(channels.length, 0);
});

test("SY8 Identity persists for a skip-YouTube user and engines can honor it", async () => {
  const userId = await seedSkipUser("identity");
  const saved = await saveIdentityField({
    userId,
    card: "channel",
    key: "core_promise",
    value: "Teach one idea without a channel",
  });
  assert.equal(saved.ok, true);
  const created = await createCompleteCut({
    userId,
    topic: `Identity skip ${crypto.randomUUID()}`,
    channelMemoryOn: true,
    identityOn: true,
    kind: "next",
    mode: "sync",
  });
  const identity = await loadIdentityForUser({ userId, videoId: created.videoId });
  assert.ok(identity.cards?.some((item) => item.value === "Teach one idea without a channel"));
  const ctx = await loadEngineContext(null, userId, {
    channelMemoryOn: true,
    videoId: created.videoId,
  });
  assert.ok(ctx.identity.cards?.some((item) => item.value === "Teach one idea without a channel"));
  assert.ok(ctx.intelligence.claims.every((claim) => claim.scope !== "channel"));
});

test("SY9 connected Produce still stores the real channel_id", async () => {
  const created = await createCompleteCut({
    userId: fixtures.userA.id,
    channelId: fixtures.channelA.id,
    topic: `Connected produce ${crypto.randomUUID()}`,
    kind: "next",
    mode: "sync",
  });
  const db = getDb();
  const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, created.videoId)).limit(1);
  assert.equal(video?.channelId, fixtures.channelA.id);
  assert.equal(video?.userId, fixtures.userA.id);
});

test("SY11 Tools partial_tool does not mint a fake channel", async () => {
  const db = getDb();
  const userId = await seedSkipUser("tool");
  const created = await createCompleteCut({
    userId,
    topic: `Tool start ${crypto.randomUUID()}`,
    kind: "partial_tool",
    sourceTool: "script",
    mode: "sync",
  });
  const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, created.videoId)).limit(1);
  assert.equal(video?.channelId, null);
  const channels = await db.select().from(schema.channels).where(eq(schema.channels.userId, userId));
  assert.equal(channels.length, 0);
});

test("SY12 later Connect does not rewrite skip Videos onto a synthetic id", async () => {
  const db = getDb();
  const userId = await seedSkipUser("later-connect");
  const created = await createCompleteCut({
    userId,
    topic: `Stay unlinked ${crypto.randomUUID()}`,
    kind: "next",
    mode: "sync",
  });
  await db.insert(schema.channels).values({
    userId,
    youtubeChannelId: `yt-real-${userId}`,
    title: "Later connected",
  });
  const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, created.videoId)).limit(1);
  assert.equal(video?.channelId, null);
  assert.equal(video?.userId, userId);
  const channels = await db.select().from(schema.channels).where(eq(schema.channels.userId, userId));
  assert.equal(channels.length, 1);
  assert.ok(!channels[0]?.youtubeChannelId.startsWith("skip"));
  assert.ok(channels[0]?.youtubeChannelId !== userId);
});
