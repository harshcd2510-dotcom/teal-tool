import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { disconnectYouTube } from "@/lib/youtube/disconnect";
import { getAccessToken } from "@/lib/youtube/client";
import { SIGN_IN_SCOPES } from "@/lib/youtube/scopes";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  const db = getDb();
  await db.insert(schema.accounts).values({
    userId: fixtures.userA.id,
    type: "oauth",
    provider: "google",
    providerAccountId: `google-disconnect-${fixtures.userA.id}`,
    access_token: "live-access",
    refresh_token: "live-refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    scope: "openid https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly",
  });
  await db.insert(schema.youtubeVideos).values({
    channelId: fixtures.channelA.id,
    youtubeVideoId: `yt-${fixtures.channelA.id}`,
    title: "A published video",
  });
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("disconnectYouTube revokes the grant, deletes YouTube data and keeps the creator's Teal work", async () => {
  const revoked: string[] = [];
  const result = await disconnectYouTube(fixtures.userA.id, {
    revoke: async (token) => {
      revoked.push(token);
      return true;
    },
  });
  assert.deepEqual(result, { googleRevoked: true, hadGoogleToken: true, youtubeDataDeleted: true });
  assert.deepEqual(revoked, ["live-refresh"]);

  const db = getDb();
  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(and(eq(schema.accounts.userId, fixtures.userA.id), eq(schema.accounts.provider, "google")));
  assert.equal(account.access_token, null);
  assert.equal(account.refresh_token, null);
  assert.equal(account.scope, SIGN_IN_SCOPES);
  assert.equal(await getAccessToken(fixtures.userA.id), null);

  const ytRows = await db
    .select()
    .from(schema.youtubeVideos)
    .where(eq(schema.youtubeVideos.channelId, fixtures.channelA.id));
  assert.equal(ytRows.length, 0);

  const [channel] = await db.select().from(schema.channels).where(eq(schema.channels.id, fixtures.channelA.id));
  assert.ok(channel.youtubeDataPurgedAt, "channel marked as purged");

  const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, fixtures.videoA.id));
  assert.ok(video, "the creator's own Video stays");
});

test("disconnectYouTube is safe to repeat and never calls Google without a token", async () => {
  const result = await disconnectYouTube(fixtures.userA.id, {
    revoke: async () => {
      throw new Error("must not revoke without a token");
    },
  });
  assert.deepEqual(result, { googleRevoked: false, hadGoogleToken: false, youtubeDataDeleted: true });
});

test("disconnectYouTube with no Google account or channel does nothing", async () => {
  const result = await disconnectYouTube(fixtures.userB.id, {
    revoke: async () => {
      throw new Error("must not revoke");
    },
  });
  assert.deepEqual(result, { googleRevoked: false, hadGoogleToken: false, youtubeDataDeleted: false });
});
