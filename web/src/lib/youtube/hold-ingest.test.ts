import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { getDb, schema } from "@/lib/db";
import { refreshChannelHold } from "@/lib/youtube/hold-ingest";
import { RETENTION_QUEUE_CAP } from "@/lib/youtube/retention-queue";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const originalFetch = globalThis.fetch;
const TOTAL = RETENTION_QUEUE_CAP + 5;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  const db = getDb();
  await db.insert(schema.accounts).values({
    userId: fixtures.userA.id,
    type: "oauth",
    provider: "google",
    providerAccountId: `google-${fixtures.userA.id}`,
    access_token: "valid-access-token",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  });
  // Oldest inserted first, so an unordered read hands back the oldest uploads.
  for (let i = 0; i < TOTAL; i += 1) {
    await db.insert(schema.youtubeVideos).values({
      channelId: fixtures.channelA.id,
      youtubeVideoId: `hold-video-${String(i).padStart(2, "0")}`,
      title: `Upload ${i}`,
      catalogKind: "regular",
      visibility: "public",
      publishedAt: new Date(Date.UTC(2026, 0, 1 + i)),
    });
  }
});

after(async () => {
  globalThis.fetch = originalFetch;
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("refreshChannelHold queues the newest uploads when the catalog exceeds the cap", async () => {
  const requested: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.host, "youtubeanalytics.googleapis.com");
    const ids = (url.searchParams.get("filters") ?? "").replace(/^video==/, "").split(",");
    requested.push(...ids);
    return Response.json({
      columnHeaders: [{ name: "video" }, { name: "averageViewPercentage" }],
      rows: ids.map((id) => [id, 40]),
    });
  }) as typeof fetch;

  const result = await refreshChannelHold({ channelId: fixtures.channelA.id, userId: fixtures.userA.id });
  assert.equal(result.updated, RETENTION_QUEUE_CAP);
  const newest = `hold-video-${String(TOTAL - 1).padStart(2, "0")}`;
  assert.ok(requested.includes(newest), "newest upload must get fresh hold");
  assert.ok(!requested.includes("hold-video-00"), "oldest upload is past the cap");
});
