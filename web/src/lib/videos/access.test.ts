import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { getOwnedVideo } from "@/lib/videos/access";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("getOwnedVideo returns video for owning user", async () => {
  const owned = await getOwnedVideo(fixtures.userA.id, fixtures.videoA.id);
  assert.ok(owned);
  assert.equal(owned.video.id, fixtures.videoA.id);
  assert.equal(owned?.channel?.id, fixtures.channelA.id);
});

test("getOwnedVideo returns null for non-owner", async () => {
  const owned = await getOwnedVideo(fixtures.userB.id, fixtures.videoA.id);
  assert.equal(owned, null);
});

test("getOwnedVideo returns null for missing video id", async () => {
  const owned = await getOwnedVideo(fixtures.userA.id, "missing-video-id");
  assert.equal(owned, null);
});

test("getOwnedVideo returns a skip-YouTube Video with no channel", async () => {
  const { getDb, schema } = await import("@/lib/db");
  const db = getDb();
  const [video] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userB.id,
      channelId: null,
      topicInput: "Skip YouTube owned video",
      kind: "next",
      status: "cut_ready",
    })
    .returning({ id: schema.videos.id });
  assert.ok(video);
  const owned = await getOwnedVideo(fixtures.userB.id, video.id);
  assert.ok(owned);
  assert.equal(owned.channel, null);
  assert.equal(owned.video.userId, fixtures.userB.id);
  const stranger = await getOwnedVideo(fixtures.userA.id, video.id);
  assert.equal(stranger, null);
});
