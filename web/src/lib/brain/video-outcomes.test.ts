import assert from "node:assert/strict";
import test, { after } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { closeDb, getDb, schema } from "@/lib/db";
import { syncMatchedVideoOutcomes } from "./video-outcomes.ts";

const userIds: string[] = [];

after(async () => {
  if (userIds.length > 0) {
    await getDb().delete(schema.users).where(inArray(schema.users.id, userIds));
  }
  await closeDb();
});

type Stage = "recommended" | "chose" | "published";

/** One matched long-form Video with hold 70% against a stored same-format baseline of 44%. */
async function seedMatchedVideo(input: {
  holdNRegular: number;
  stages: Array<{ stage: Stage; at: Date; actor?: "system" | "user" }>;
}) {
  const db = getDb();
  const stamp = `outcomes-${crypto.randomUUID()}`;
  const [user] = await db
    .insert(schema.users)
    .values({ id: stamp, email: `${stamp}@test.local`, name: "Outcome test" })
    .returning({ id: schema.users.id });
  userIds.push(user.id);
  const [channel] = await db
    .insert(schema.channels)
    .values({ userId: user.id, youtubeChannelId: `yt-${stamp}`, title: "Outcome channel", oauthScopes: [] })
    .returning({ id: schema.channels.id });
  const youtubeVideoId = `vid-${stamp}`.slice(0, 40);
  await db.insert(schema.youtubeVideos).values({
    channelId: channel.id,
    youtubeVideoId,
    title: "Matched upload",
    catalogKind: "regular",
    privacyStatus: "public",
    durationS: 600,
    avgViewPercentage: 70,
  });
  await db.insert(schema.reachDaily).values({
    channelId: channel.id,
    youtubeVideoId,
    date: "2026-09-01",
    impressions: 5000,
    impressionsCtr: 5,
    trafficSourceType: "browse",
  });
  await db.insert(schema.brainProfiles).values({
    channelId: channel.id,
    packagingJson: {
      learningVideoN: input.holdNRegular,
      learningVisibility: "public",
      learningKindCounts: { regular: input.holdNRegular },
      browseCtrMedianRegular: 4,
    },
    contentJson: {
      holdMedian: 44,
      holdMedianRegular: 44,
      holdNRegular: input.holdNRegular,
      holdNShort: 0,
      holdFormatsMixed: false,
    },
  });
  const [video] = await db
    .insert(schema.videos)
    .values({
      userId: user.id,
      channelId: channel.id,
      topicInput: "Outcome test topic",
      youtubeVideoId,
      status: "learning",
    })
    .returning({ id: schema.videos.id });
  for (const row of input.stages) {
    await db.insert(schema.interventions).values({
      videoId: video.id,
      stage: row.stage,
      block: row.stage === "published" ? "publish" : "package",
      actor: row.actor ?? "system",
      at: row.at,
      afterJson: {},
    });
  }
  return { channelId: channel.id, videoId: video.id };
}

async function lessonsFor(videoId: string) {
  return getDb().select().from(schema.lessons).where(eq(schema.lessons.videoId, videoId));
}

const t0 = new Date("2026-09-01T10:00:00Z");
const t1 = new Date("2026-09-02T10:00:00Z");
const t2 = new Date("2026-09-03T10:00:00Z");

test("outcome lesson: the judged Video is not its own comparable (5 in rollup = 4 comparables → no applied lesson)", async () => {
  const { channelId, videoId } = await seedMatchedVideo({
    holdNRegular: 5,
    stages: [
      { stage: "recommended", at: t0 },
      { stage: "chose", at: t1, actor: "user" },
      { stage: "published", at: t2 },
    ],
  });
  await syncMatchedVideoOutcomes(channelId, videoId);
  const rows = await lessonsFor(videoId);
  assert.ok(rows.length > 0, "outcome rows are still stored");
  assert.equal(rows.filter((row) => row.applied).length, 0);
  assert.ok(rows.every((row) => row.evidenceN <= 4));
});

test("outcome lesson: a hold win never applies the single-Video CTR packaging row", async () => {
  const { channelId, videoId } = await seedMatchedVideo({
    holdNRegular: 6,
    stages: [
      { stage: "recommended", at: t0 },
      { stage: "chose", at: t1, actor: "user" },
      { stage: "published", at: t2 },
    ],
  });
  await syncMatchedVideoOutcomes(channelId, videoId);
  const rows = await lessonsFor(videoId);
  const content = rows.find((row) => row.baselineWindow === "outcome:content");
  const packaging = rows.find((row) => row.baselineWindow === "outcome:packaging");
  assert.equal(content?.applied, true, "hold above baseline with n=5 comparables + recommend→choose applies");
  assert.ok(packaging, "packaging fact is still stored");
  assert.equal(packaging.applied, false);
  assert.equal(packaging.confidence, "low");
  assert.equal(content?.evidenceN, 5);
});

test("outcome lesson: a package chosen after publish (Rescue) does not count as recommend→choose", async () => {
  const { channelId, videoId } = await seedMatchedVideo({
    holdNRegular: 6,
    stages: [
      { stage: "recommended", at: t0 },
      { stage: "published", at: t0 },
      { stage: "chose", at: t1, actor: "user" },
    ],
  });
  await syncMatchedVideoOutcomes(channelId, videoId);
  const rows = await getDb()
    .select()
    .from(schema.lessons)
    .where(and(eq(schema.lessons.videoId, videoId), eq(schema.lessons.applied, true)));
  assert.equal(rows.length, 0);
  const [judged] = await getDb()
    .select()
    .from(schema.interventions)
    .where(and(eq(schema.interventions.videoId, videoId), eq(schema.interventions.stage, "lesson")));
  const judgment = (judged?.afterJson as { judgment?: { status?: string } } | null)?.judgment;
  assert.equal(judgment?.status, "hypothesis");
});

test("outcome lesson: Produce's automatic system choice is not a creator choice (no applied lesson)", async () => {
  const { channelId, videoId } = await seedMatchedVideo({
    holdNRegular: 6,
    stages: [
      { stage: "recommended", at: t0, actor: "system" },
      { stage: "chose", at: t1, actor: "system" },
      { stage: "published", at: t2 },
    ],
  });
  await syncMatchedVideoOutcomes(channelId, videoId);
  const rows = await lessonsFor(videoId);
  const content = rows.find((row) => row.baselineWindow === "outcome:content");
  assert.ok(content, "the outcome is still stored");
  assert.equal(content.applied, false);
  assert.equal(content.confidence, "low");
});

test("outcome lesson: a revoked lesson stays revoked when hold rises again", async () => {
  const { channelId, videoId } = await seedMatchedVideo({
    holdNRegular: 6,
    stages: [
      { stage: "recommended", at: t0 },
      { stage: "chose", at: t1, actor: "user" },
      { stage: "published", at: t2 },
    ],
  });
  const db = getDb();
  // Earlier sync: the lesson was revoked (hold fell below baseline), then a later neutral read.
  await db.insert(schema.interventions).values([
    {
      videoId,
      stage: "lesson",
      block: "publish",
      actor: "system",
      at: new Date("2026-09-10T10:00:00Z"),
      afterJson: { youtubeVideoId: "old", impressions: 5000, hold: 30, judgment: { status: "revoke", text: "Revoke" } },
    },
    {
      videoId,
      stage: "lesson",
      block: "publish",
      actor: "system",
      at: new Date("2026-09-11T10:00:00Z"),
      afterJson: {
        youtubeVideoId: "old",
        impressions: 5000,
        hold: 31,
        judgment: { status: "observation", causal: false, text: "Outcome facts stored." },
      },
    },
  ]);
  await syncMatchedVideoOutcomes(channelId, videoId);
  const content = (await lessonsFor(videoId)).find((row) => row.baselineWindow === "outcome:content");
  assert.ok(content, "the outcome is still stored");
  assert.equal(content.applied, false);
  assert.equal(content.confidence, "low");
});

test("outcome lesson: a revoke caused by a baseline shift is recorded and stays revoked when the baseline recovers", async () => {
  const { channelId, videoId } = await seedMatchedVideo({
    holdNRegular: 6,
    stages: [
      { stage: "recommended", at: t0 },
      { stage: "chose", at: t1, actor: "user" },
      { stage: "published", at: t2 },
    ],
  });
  const db = getDb();
  const setBaseline = (holdMedianRegular: number) =>
    db
      .update(schema.brainProfiles)
      .set({
        contentJson: { holdMedian: holdMedianRegular, holdMedianRegular, holdNRegular: 6, holdNShort: 0, holdFormatsMixed: false },
      })
      .where(eq(schema.brainProfiles.channelId, channelId));
  const content = async () => (await lessonsFor(videoId)).find((row) => row.baselineWindow === "outcome:content");

  await syncMatchedVideoOutcomes(channelId, videoId);
  assert.equal((await content())?.applied, true, "70% vs 44% earns the lesson");

  await setBaseline(90); // same Video facts, channel baseline moves above it → revoke
  await syncMatchedVideoOutcomes(channelId, videoId);
  assert.equal((await content())?.applied, false);

  await setBaseline(44); // baseline recovers; the creator never re-enabled it
  await syncMatchedVideoOutcomes(channelId, videoId);
  assert.equal((await content())?.applied, false, "revoke must stay sticky");
});
