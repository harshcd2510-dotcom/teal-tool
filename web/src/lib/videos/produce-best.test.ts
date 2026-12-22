import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  activeProduceHold,
  capProduceBestSize,
  finishProduceBest,
  holdProduceBest,
  produceBestReason,
  recordProduceBestAnswers,
} from "@/lib/llm/best";
import { saveIdentitySettings } from "@/lib/identity/store";
import { claimVoiceBuild, deleteVoiceProfile, finishVoiceBuild } from "@/lib/voice/profile-store";
import { measuredProfile } from "@/lib/voice/profile";
import { produceBestSize } from "@/lib/videos/engine-context";
import { creditBalance, holdCredits } from "@/lib/metering/credits";
import { createCompleteCut } from "@/lib/videos/create-cut";
import { ProduceFailedError } from "@/lib/videos/produce-failure-recovery";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = { ...process.env };
const createdVideos: string[] = [];

async function resetCredits() {
  const db = getDb();
  await db.delete(schema.creditHolds).where(eq(schema.creditHolds.userId, fixtures.userA.id));
  await db.delete(schema.creditPeriods).where(eq(schema.creditPeriods.userId, fixtures.userA.id));
}

before(async () => {
  process.env.TEAL_PRODUCE_STAGE_MIN_MS = "0";
  ({ fixtures, cleanup } = await seedTestFixtures());
});
beforeEach(async () => {
  process.env.TEAL_DEFAULT_PLAN = "starter";
  process.env.ANTHROPIC_API_KEY = "a"; // a Best model is configured; engines still use templates
  delete process.env.TEAL_PRODUCE_FAIL_STAGE;
  await resetCredits();
});
after(async () => {
  await resetCredits();
  if (createdVideos.length > 0) await getDb().delete(schema.videos).where(inArray(schema.videos.id, createdVideos));
  process.env = saved;
  await cleanup();
});

async function holdStatus(videoId: string) {
  const [row] = await getDb()
    .select({ status: schema.creditHolds.status })
    .from(schema.creditHolds)
    .where(eq(schema.creditHolds.reason, produceBestReason(videoId)));
  return row?.status;
}

function produce(beforeSchedule?: (videoId: string) => Promise<void>) {
  return createCompleteCut({
    userId: fixtures.userA.id,
    channelId: fixtures.channelA.id,
    topic: `Best produce ${crypto.randomUUID()}`,
    kind: "next",
    mode: "sync",
    beforeSchedule,
  });
}

test("the Best hold is tied to the new Video before its stages run", async () => {
  let heldAtStart: unknown = null;
  const result = await produce(async (videoId) => {
    assert.equal(await holdProduceBest(fixtures.userA.id, videoId), true);
    heldAtStart = await activeProduceHold(videoId);
  });
  createdVideos.push(result.videoId);
  assert.ok(heldAtStart);
  // Templates answered (no Best model call was made), so the 15 credits come back.
  assert.equal(await holdStatus(result.videoId), "refunded");
  const balance = await creditBalance(fixtures.userA.id);
  assert.equal(balance.held, 0);
  assert.equal(balance.used, 0);
});

test("a failed stage refunds the Best hold", async () => {
  process.env.TEAL_PRODUCE_FAIL_STAGE = "script";
  let videoId = "";
  await assert.rejects(
    () =>
      produce(async (id) => {
        videoId = id;
        await holdProduceBest(fixtures.userA.id, id);
      }),
    ProduceFailedError,
  );
  createdVideos.push(videoId);
  assert.equal(await holdStatus(videoId), "refunded");
  assert.equal((await creditBalance(fixtures.userA.id)).held, 0);
});

test("a finished Produce with Best answers is charged once", async () => {
  const hold = await holdCredits({ userId: fixtures.userA.id, amount: 15, reason: produceBestReason("v-test") });
  assert.ok("holdId" in hold);
  await recordProduceBestAnswers(hold.holdId, 3);
  assert.equal(await finishProduceBest(hold.holdId, "complete"), "charged");
  assert.equal(await finishProduceBest(hold.holdId, "failed"), "noop");
  const balance = await creditBalance(fixtures.userA.id);
  assert.equal(balance.used, 15);
  assert.equal(balance.held, 0);
});

test("a resumed worker settles from recorded Best answers, not its own count", async () => {
  const hold = await holdCredits({ userId: fixtures.userA.id, amount: 15, reason: produceBestReason("v-resume") });
  assert.ok("holdId" in hold);
  // The first worker committed a stage with a Best answer, then died; the resuming worker saw none.
  await recordProduceBestAnswers(hold.holdId, 1);
  assert.equal(await finishProduceBest(hold.holdId, "complete"), "charged");
});

test("a finished Produce with no recorded Best answers is refunded", async () => {
  const hold = await holdCredits({ userId: fixtures.userA.id, amount: 15, reason: produceBestReason("v-none") });
  assert.ok("holdId" in hold);
  assert.equal(await finishProduceBest(hold.holdId, "complete"), "refunded");
});

test("not enough credits: no hold, Produce runs on Auto", async () => {
  await holdCredits({ userId: fixtures.userA.id, amount: 40, reason: "test" });
  const result = await produce(async (videoId) => {
    assert.equal(await holdProduceBest(fixtures.userA.id, videoId), false);
  });
  createdVideos.push(result.videoId);
  assert.equal(await holdStatus(result.videoId), undefined);
});

test("Best Produce price: 15, or 20 when the Script stage would run the voice pass", async () => {
  const userId = fixtures.userA.id;
  try {
    assert.equal(await produceBestSize(userId), "produce");
    assert.ok(await claimVoiceBuild(userId));
    await finishVoiceBuild(userId, {
      sourceKey: "test",
      profile: measuredProfile([
        { id: "a", filename: "a.txt", format: "text", text: "So here's the thing. You don't need a big camera. You need a reason to film.", durationMs: 0 },
      ]),
    });
    assert.equal(await produceBestSize(userId), "produceVoice");

    // Identity off for one Video (the Home composer's switch) is saved before the hold: no voice pass, no voice price.
    const result = await produce();
    createdVideos.push(result.videoId);
    await getDb().insert(schema.videoIdentityOverrides).values({ videoId: result.videoId, global: "force_off" });
    assert.equal(await produceBestSize(userId, result.videoId), "produce");

    await saveIdentitySettings(userId, { voiceOn: false });
    assert.equal(await produceBestSize(userId), "produce");
  } finally {
    await saveIdentitySettings(userId, { voiceOn: true });
    await deleteVoiceProfile(userId);
  }
});

test("Best Produce never holds more than the price the creator saw", () => {
  assert.equal(capProduceBestSize("produceVoice", "20"), "produceVoice");
  assert.equal(capProduceBestSize("produceVoice", "15"), "produce");
  assert.equal(capProduceBestSize("produceVoice", null), "produce");
  assert.equal(capProduceBestSize("produce", "20"), "produce");
});

test("only a hold at the voice price lets the Script stage run the voice pass", async () => {
  assert.equal(await holdProduceBest(fixtures.userA.id, "v-voice", "produceVoice"), true);
  assert.equal((await activeProduceHold("v-voice"))?.voicePass, true);
  assert.equal(await holdProduceBest(fixtures.userA.id, "v-plain"), true);
  assert.equal((await activeProduceHold("v-plain"))?.voicePass, false);
  assert.equal((await creditBalance(fixtures.userA.id)).held, 35);
});
