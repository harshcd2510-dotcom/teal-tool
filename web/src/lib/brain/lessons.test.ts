import assert from "node:assert/strict";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { closeDb, getDb, schema } from "@/lib/db";
import { MIN_LESSON_EVIDENCE } from "@/lib/intelligence/thresholds";
import {
  loadVerifiedLessons,
  markLessonsApplied,
  MIN_LESSON_EVIDENCE as lessonsEvidence,
  syncVerifiedLessons,
} from "./lessons.ts";

const userIds: string[] = [];

after(async () => {
  if (userIds.length > 0) {
    await getDb().delete(schema.users).where(inArray(schema.users.id, userIds));
  }
  await closeDb();
});

async function seedChannel(label: string) {
  const db = getDb();
  const stamp = `lessons-${label}-${crypto.randomUUID()}`;
  const [user] = await db
    .insert(schema.users)
    .values({ id: stamp, email: `${stamp}@test.local`, name: label })
    .returning({ id: schema.users.id });
  userIds.push(user.id);
  const [channel] = await db
    .insert(schema.channels)
    .values({
      userId: user.id,
      youtubeChannelId: `yt-${stamp}`,
      title: `${label} channel`,
      oauthScopes: [],
    })
    .returning({ id: schema.channels.id });
  return channel.id;
}

function eligiblePackaging(n: number) {
  return {
    learningVideoN: n,
    reachImpressions: 5000,
    browseCtrMedian: 4.2,
    kindCounts: { regular: n },
  };
}

async function verifiedRows(channelId: string) {
  const rows = await getDb().select().from(schema.lessons).where(eq(schema.lessons.channelId, channelId));
  return rows.filter((row) => typeof row.baselineWindow === "string" && row.baselineWindow.startsWith("verified:"));
}

test("lessons.ts re-exports the same evidence floor the draft path uses", () => {
  assert.equal(lessonsEvidence, MIN_LESSON_EVIDENCE);
  assert.equal(lessonsEvidence, 5);
});

test("syncVerifiedLessons inserts unapplied verified drafts; load omits them until marked", async () => {
  const channelId = await seedChannel("insert");
  await syncVerifiedLessons(channelId, eligiblePackaging(8), { holdMedian: 44 });
  const stored = await verifiedRows(channelId);
  assert.ok(stored.some((row) => row.baselineWindow === "verified:packaging"));
  assert.ok(stored.some((row) => row.baselineWindow === "verified:content"));
  assert.ok(stored.every((row) => row.applied === false));
  assert.ok(stored.every((row) => row.confidence === "medium"));
  assert.ok(stored.every((row) => row.evidenceN === 8));
  assert.deepEqual(await loadVerifiedLessons(channelId), []);
});

test("syncVerifiedLessons confidence is high at n>=15 and medium below", async () => {
  const highId = await seedChannel("high");
  await syncVerifiedLessons(highId, eligiblePackaging(15), {});
  const high = await verifiedRows(highId);
  assert.ok(high.length > 0);
  assert.ok(high.every((row) => row.confidence === "high"));

  const midId = await seedChannel("mid");
  await syncVerifiedLessons(midId, eligiblePackaging(14), {});
  const mid = await verifiedRows(midId);
  assert.ok(mid.length > 0);
  assert.ok(mid.every((row) => row.confidence === "medium"));
});

test("syncVerifiedLessons updates belief and evidence on an existing verified key and keeps it unapplied", async () => {
  const channelId = await seedChannel("update");
  await syncVerifiedLessons(channelId, eligiblePackaging(8), { holdMedian: 40 });
  const before = (await verifiedRows(channelId)).find((row) => row.baselineWindow === "verified:content");
  assert.ok(before);
  await getDb().update(schema.lessons).set({ applied: true }).where(eq(schema.lessons.id, before.id));

  await syncVerifiedLessons(channelId, eligiblePackaging(9), { holdMedian: 51 });
  const after = (await verifiedRows(channelId)).find((row) => row.baselineWindow === "verified:content");
  assert.ok(after);
  assert.equal(after.id, before.id);
  assert.equal(after.applied, false);
  assert.equal(after.evidenceN, 9);
  assert.match(after.belief, /Median hold on the learning catalog is 51% \(n=9\)/);
});

test("syncVerifiedLessons demotes verified keys that drop out of the draft set", async () => {
  const channelId = await seedChannel("demote");
  await syncVerifiedLessons(channelId, eligiblePackaging(8), { holdMedian: 44 });
  await syncVerifiedLessons(channelId, { learningVideoN: 2 }, {});
  const stored = await verifiedRows(channelId);
  assert.ok(stored.length > 0);
  assert.ok(stored.every((row) => row.applied === false));
  assert.ok(stored.every((row) => row.confidence === "low"));
});

test("a demoted verified catalog lesson stays unapplied when the facts become eligible again", async () => {
  const channelId = await seedChannel("sticky");
  await syncVerifiedLessons(channelId, eligiblePackaging(8), { holdMedian: 44 });
  const [draft] = await verifiedRows(channelId);
  assert.ok(draft);
  await markLessonsApplied([draft.id]);
  assert.equal((await loadVerifiedLessons(channelId)).some((row) => row.id === draft.id), true);

  await syncVerifiedLessons(channelId, { learningVideoN: 1 }, {});
  assert.deepEqual(await loadVerifiedLessons(channelId), []);

  await syncVerifiedLessons(channelId, eligiblePackaging(8), { holdMedian: 44 });
  const restored = (await verifiedRows(channelId)).find((row) => row.id === draft.id);
  assert.ok(restored);
  assert.equal(restored.applied, false);
  assert.equal(restored.confidence, "medium");
  assert.deepEqual(await loadVerifiedLessons(channelId), []);
});

test("syncVerifiedLessons does not rewrite outcome rows that share the channel", async () => {
  const channelId = await seedChannel("outcome");
  const [outcome] = await getDb()
    .insert(schema.lessons)
    .values({
      channelId,
      kind: "content",
      belief: "Hold on this published id is above the same-format baseline. Correlation only.",
      evidenceN: 8,
      confidence: "medium",
      applied: true,
      baselineWindow: "outcome:content",
    })
    .returning({ id: schema.lessons.id, applied: schema.lessons.applied, confidence: schema.lessons.confidence });
  await syncVerifiedLessons(channelId, { learningVideoN: 2 }, {});
  const [after] = await getDb().select().from(schema.lessons).where(eq(schema.lessons.id, outcome.id));
  assert.equal(after.applied, true);
  assert.equal(after.confidence, "medium");
  assert.equal(after.baselineWindow, "outcome:content");
});

test("loadVerifiedLessons returns applied medium/high lessons with n>=5 on that channel only", async () => {
  const channelA = await seedChannel("load-a");
  const channelB = await seedChannel("load-b");
  const db = getDb();
  const [keep] = await db
    .insert(schema.lessons)
    .values({
      channelId: channelA,
      kind: "content",
      belief: "Median hold on long-form is 44% (n=8). Retention is content.",
      evidenceN: MIN_LESSON_EVIDENCE,
      confidence: "medium",
      applied: true,
      baselineWindow: "verified:content",
    })
    .returning({ id: schema.lessons.id });
  await db.insert(schema.lessons).values([
    {
      channelId: channelA,
      kind: "packaging",
      belief: "Thin n must not load.",
      evidenceN: MIN_LESSON_EVIDENCE - 1,
      confidence: "high",
      applied: true,
      baselineWindow: "verified:packaging",
    },
    {
      channelId: channelA,
      kind: "content",
      belief: "Low confidence must not load.",
      evidenceN: 8,
      confidence: "low",
      applied: true,
      baselineWindow: "verified:content:other",
    },
    {
      channelId: channelA,
      kind: "content",
      belief: "Unapplied must not load.",
      evidenceN: 8,
      confidence: "high",
      applied: false,
      baselineWindow: "verified:content:draft",
    },
    {
      channelId: channelB,
      kind: "content",
      belief: "Other channel must not load.",
      evidenceN: 8,
      confidence: "high",
      applied: true,
      baselineWindow: "verified:content",
    },
  ]);

  const loaded = await loadVerifiedLessons(channelA);
  assert.equal(loaded.length, 1);
  assert.deepEqual(loaded[0], {
    id: keep.id,
    kind: "content",
    belief: "Median hold on long-form is 44% (n=8). Retention is content.",
    evidenceN: MIN_LESSON_EVIDENCE,
    confidence: "medium",
    applied: true,
  });
});

test("loadVerifiedLessons drops 20–30s folklore with hyphen or en-dash", async () => {
  const channelId = await seedChannel("folk");
  await getDb().insert(schema.lessons).values([
    {
      channelId,
      kind: "structure",
      belief: "Keep the spoken hook about 20-30s and show the result before the walkthrough.",
      evidenceN: 12,
      confidence: "high",
      applied: true,
      baselineWindow: "verified:structure",
    },
    {
      channelId,
      kind: "structure",
      belief: "Keep the spoken hook about 20–30s and show the result before the walkthrough.",
      evidenceN: 12,
      confidence: "high",
      applied: true,
      baselineWindow: "verified:structure:en",
    },
  ]);
  assert.deepEqual(await loadVerifiedLessons(channelId), []);
});

test("markLessonsApplied sets applied on the given ids and no-ops on an empty list", async () => {
  const channelId = await seedChannel("mark");
  const db = getDb();
  const inserted = await db
    .insert(schema.lessons)
    .values([
      {
        channelId,
        kind: "packaging",
        belief: "Eligible packaging draft.",
        evidenceN: 8,
        confidence: "medium",
        applied: false,
        baselineWindow: "verified:packaging",
      },
      {
        channelId,
        kind: "content",
        belief: "Leave this one unapplied.",
        evidenceN: 8,
        confidence: "medium",
        applied: false,
        baselineWindow: "verified:content",
      },
    ])
    .returning({ id: schema.lessons.id, baselineWindow: schema.lessons.baselineWindow });
  const packaging = inserted.find((row) => row.baselineWindow === "verified:packaging");
  const content = inserted.find((row) => row.baselineWindow === "verified:content");
  assert.ok(packaging);
  assert.ok(content);

  await markLessonsApplied([]);
  const untouched = await db.select().from(schema.lessons).where(eq(schema.lessons.id, packaging.id));
  assert.equal(untouched[0]?.applied, false);

  await markLessonsApplied([packaging.id]);
  const loaded = await loadVerifiedLessons(channelId);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0]?.id, packaging.id);
  const leftover = await db.select().from(schema.lessons).where(eq(schema.lessons.id, content.id));
  assert.equal(leftover[0]?.applied, false);
});

test("loadVerifiedLessons drops 20—30s folklore written with an em-dash", async () => {
  const channelId = await seedChannel("emdash");
  await getDb().insert(schema.lessons).values({
    channelId,
    kind: "structure",
    belief: "Keep the spoken hook about 20—30s and show the result before the walkthrough.",
    evidenceN: 12,
    confidence: "high",
    applied: true,
    baselineWindow: "verified:structure",
  });
  assert.deepEqual(await loadVerifiedLessons(channelId), []);
});
