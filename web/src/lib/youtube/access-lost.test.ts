import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import {
  YOUTUBE_DATA_RETENTION_DAYS,
  channelsDueForPurge,
  clearGoogleAccessLost,
  isGoogleGrantRevoked,
  markGoogleAccessLost,
  purgeChannelYoutubeData,
} from "./access-lost.ts";
import { YoutubeApiError, refreshAccessToken } from "./client.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const DAY = 86_400_000;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  await cleanup();
});

async function channelRow() {
  const [row] = await getDb().select().from(schema.channels).where(eq(schema.channels.id, fixtures.channelA.id));
  return row;
}

async function seedYoutubeData() {
  const db = getDb();
  const channelId = fixtures.channelA.id;
  await db
    .update(schema.channels)
    .set({ title: "Real Title", customUrl: "@real", uploadsPlaylistId: "UUreal", reportingJobBasicId: "job-1" })
    .where(eq(schema.channels.id, channelId));
  await db.insert(schema.youtubeVideos).values({ channelId, youtubeVideoId: "yt1", title: "A video" });
  await db.insert(schema.reachDaily).values({ channelId, youtubeVideoId: "yt1", date: "2026-09-01", impressions: 10 });
  await db.insert(schema.retentionPoints).values({ channelId, youtubeVideoId: "yt1", elapsedRatio: 0.5 });
  await db.insert(schema.captionCues).values({ channelId, youtubeVideoId: "yt1", startMs: 0, endMs: 1000, text: "hi" });
  await db.insert(schema.brainProfiles).values({ channelId }).onConflictDoNothing();
  await db.insert(schema.lessons).values({ channelId, kind: "packaging", belief: "Faces win" });
}

async function count(table: typeof schema.youtubeVideos | typeof schema.reachDaily | typeof schema.retentionPoints | typeof schema.captionCues | typeof schema.lessons) {
  return (await getDb().select().from(table).where(eq(table.channelId, fixtures.channelA.id))).length;
}

beforeEach(async () => {
  await getDb()
    .update(schema.channels)
    .set({ googleAccessLostAt: null, youtubeDataPurgedAt: null })
    .where(eq(schema.channels.id, fixtures.channelA.id));
});

test("only a dead refresh token (invalid_grant) counts as revoked; 401/403 and quota errors don't", () => {
  assert.equal(isGoogleGrantRevoked(new YoutubeApiError("x", 400, '{"error":"invalid_grant"}')), true);
  assert.equal(isGoogleGrantRevoked(new YoutubeApiError("x", 403, "quotaExceeded")), false);
  assert.equal(isGoogleGrantRevoked(new YoutubeApiError("x", 401, "")), false);
  assert.equal(isGoogleGrantRevoked(new Error("invalid_grant")), false);
});

test("detection lag (1 day) + daily purge (1 day) + window stays within YouTube's 30 days", () => {
  assert.ok(YOUTUBE_DATA_RETENTION_DAYS + 2 <= 30);
});

test("markGoogleAccessLost keeps the first time access was lost", async () => {
  const first = new Date("2026-09-01T00:00:00Z");
  await markGoogleAccessLost(fixtures.userA.id, first);
  await markGoogleAccessLost(fixtures.userA.id, new Date("2026-09-05T00:00:00Z"));
  assert.equal((await channelRow()).googleAccessLostAt?.toISOString(), first.toISOString());
  await clearGoogleAccessLost(fixtures.userA.id);
  assert.equal((await channelRow()).googleAccessLostAt, null);
});

test("a channel is due for purge only after the retention window without access", async () => {
  const now = new Date("2026-10-31T00:00:00Z");
  await markGoogleAccessLost(fixtures.userA.id, new Date(now.getTime() - (YOUTUBE_DATA_RETENTION_DAYS - 1) * DAY));
  assert.ok(!(await channelsDueForPurge(now)).includes(fixtures.channelA.id));
  await clearGoogleAccessLost(fixtures.userA.id);
  await markGoogleAccessLost(fixtures.userA.id, new Date(now.getTime() - YOUTUBE_DATA_RETENTION_DAYS * DAY));
  assert.ok((await channelsDueForPurge(now)).includes(fixtures.channelA.id));
});

test("purge deletes YouTube API data but keeps the creator's own work", async () => {
  await seedYoutubeData();
  const now = new Date();
  await markGoogleAccessLost(fixtures.userA.id, new Date(now.getTime() - 31 * DAY));
  assert.equal(await purgeChannelYoutubeData(fixtures.channelA.id, now), true);

  for (const table of [schema.youtubeVideos, schema.reachDaily, schema.retentionPoints, schema.captionCues, schema.lessons]) {
    assert.equal(await count(table), 0);
  }
  const brain = await getDb().select().from(schema.brainProfiles).where(eq(schema.brainProfiles.channelId, fixtures.channelA.id));
  assert.equal(brain.length, 0);
  const channel = await channelRow();
  assert.equal(channel.title, "YouTube channel");
  assert.equal(channel.customUrl, null);
  assert.equal(channel.uploadsPlaylistId, null);
  assert.equal(channel.reportingJobBasicId, null);
  assert.ok(channel.youtubeDataPurgedAt);
  const videos = await getDb().select().from(schema.videos).where(eq(schema.videos.id, fixtures.videoA.id));
  assert.equal(videos.length, 1, "creator's Teal videos stay");
  assert.ok(!(await channelsDueForPurge(now)).includes(fixtures.channelA.id), "purged once");
});

test("purge does nothing when access came back first", async () => {
  await seedYoutubeData();
  const now = new Date();
  await markGoogleAccessLost(fixtures.userA.id, new Date(now.getTime() - 31 * DAY));
  await clearGoogleAccessLost(fixtures.userA.id);
  assert.equal(await purgeChannelYoutubeData(fixtures.channelA.id, now), false);
  assert.equal(await count(schema.youtubeVideos), 1);
  await getDb().delete(schema.youtubeVideos).where(eq(schema.youtubeVideos.channelId, fixtures.channelA.id));
  await getDb().delete(schema.reachDaily).where(eq(schema.reachDaily.channelId, fixtures.channelA.id));
  await getDb().delete(schema.retentionPoints).where(eq(schema.retentionPoints.channelId, fixtures.channelA.id));
  await getDb().delete(schema.captionCues).where(eq(schema.captionCues.channelId, fixtures.channelA.id));
  await getDb().delete(schema.lessons).where(eq(schema.lessons.channelId, fixtures.channelA.id));
});

test("token refresh: invalid_grant starts the clock, a good refresh stops it", async (t) => {
  const db = getDb();
  await db.insert(schema.accounts).values({
    userId: fixtures.userA.id,
    type: "oauth",
    provider: "google",
    providerAccountId: `acct-${fixtures.userA.id}`,
    refresh_token: "r",
    access_token: "a",
    expires_at: 1,
  });
  const [account] = await db.select().from(schema.accounts).where(eq(schema.accounts.userId, fixtures.userA.id));

  t.mock.method(globalThis, "fetch", async () => new Response('{"error":"invalid_grant"}', { status: 400 }));
  await assert.rejects(refreshAccessToken(account));
  assert.ok((await channelRow()).googleAccessLostAt);

  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () => Response.json({ access_token: "new", expires_in: 3600 }));
  assert.equal(await refreshAccessToken(account), "new");
  assert.equal((await channelRow()).googleAccessLostAt, null);
});
