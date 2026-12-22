import assert from "node:assert/strict";
import test, { after } from "node:test";
import { inArray } from "drizzle-orm";
import { closeDb, getDb, schema } from "@/lib/db";
import { recomputeBrain } from "./recompute.ts";

const userIds: string[] = [];

after(async () => {
  if (userIds.length > 0) {
    await getDb().delete(schema.users).where(inArray(schema.users.id, userIds));
  }
  await closeDb();
});

type VideoSeed = {
  id: string;
  kind: "regular" | "short" | "replay";
  hold: number | null;
  impressions: number;
  ctr: number;
};

async function seedChannel(learnFromNonPublic: boolean, videos: VideoSeed[]) {
  const db = getDb();
  const stamp = `recompute-${crypto.randomUUID()}`;
  const [user] = await db
    .insert(schema.users)
    .values({ id: stamp, email: `${stamp}@test.local`, name: "Recompute test" })
    .returning({ id: schema.users.id });
  userIds.push(user.id);
  const [channel] = await db
    .insert(schema.channels)
    .values({
      userId: user.id,
      youtubeChannelId: `yt-${stamp}`,
      title: "Recompute channel",
      oauthScopes: [],
      learnFromNonPublic,
    })
    .returning({ id: schema.channels.id });
  for (const video of videos) {
    await db.insert(schema.youtubeVideos).values({
      channelId: channel.id,
      youtubeVideoId: video.id,
      title: video.id,
      catalogKind: video.kind,
      privacyStatus: "public",
      durationS: video.kind === "short" ? 40 : 900,
      avgViewPercentage: video.hold,
    });
    await db.insert(schema.reachDaily).values({
      channelId: channel.id,
      youtubeVideoId: video.id,
      date: "2026-09-01",
      impressions: video.impressions,
      impressionsCtr: video.ctr,
      trafficSourceType: "browse",
    });
  }
  return channel.id;
}

function regulars(n: number): VideoSeed[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    kind: "regular" as const,
    hold: 40 + i,
    impressions: 1000,
    ctr: 4,
  }));
}

test("recompute: Shorts + long-form catalog never stores one combined CTR, even when only one format has hold", async () => {
  const shorts: VideoSeed[] = Array.from({ length: 5 }, (_, i) => ({
    id: `s${i}`,
    kind: "short",
    hold: null,
    impressions: 1000,
    ctr: 10,
  }));
  const channelId = await seedChannel(false, [...regulars(5), ...shorts]);
  const { packaging } = await recomputeBrain(channelId);
  assert.equal(packaging.formatsMixed, true);
  assert.equal(packaging.browseCtrMedian, null);
  assert.equal(packaging.searchCtrMedian, null);
  assert.ok(Math.abs((packaging.browseCtrMedianRegular ?? 0) - 4) < 0.01);
  assert.ok(Math.abs((packaging.browseCtrMedianShort ?? 0) - 10) < 0.01);
});

test("recompute: learn_from_non_public never pulls replay/livestream Reach into the learning CTR", async () => {
  const replay: VideoSeed = { id: "replay0", kind: "replay", hold: null, impressions: 50_000, ctr: 1 };
  const channelId = await seedChannel(true, [...regulars(5), replay]);
  const { packaging } = await recomputeBrain(channelId);
  assert.equal(packaging.learningVideoN, 5);
  assert.equal(packaging.reachImpressions, 5000);
  assert.ok(Math.abs((packaging.browseCtrMedian ?? 0) - 4) < 0.01, `got ${packaging.browseCtrMedian}`);
});
