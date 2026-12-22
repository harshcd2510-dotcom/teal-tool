import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, or } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "../db/schema.ts";
import { persistTealChoiceEvents, postgresChoiceSink, loadChannelChoiceLoopFromDb } from "./teal-choice-record.ts";
import {
  eventForPackageChoice,
  eventForPackageUsed,
  eventsForPackageCut,
  listTealChoiceEventsForChannel,
} from "./teal-choice-events.ts";
import { readChannelChoiceLoop } from "./teal-choice-reads.ts";
import { MIN_LESSON_EVIDENCE } from "./thresholds.ts";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
config({ path: join(webRoot, ".env.local") });
config({ path: join(webRoot, ".env") });

const DEFAULT_TEST_DATABASE_URL = "postgres://teal:teal@localhost:5432/teal";

const packages = [
  { id: "will-replace", slot: "a" as const, title: "Payoff title", job: "browse" as const, recommended: true, chosen: true },
  { id: "will-replace-b", slot: "b" as const, title: "Search title", job: "search" as const, recommended: false, chosen: false },
];

function resolveChoiceTestDatabaseUrl(databaseUrl = process.env.DATABASE_URL): string {
  const fromEnv = databaseUrl?.trim();
  return fromEnv || DEFAULT_TEST_DATABASE_URL;
}

function interpretChoiceEventsSchemaProbe(exists: unknown): "ready" | "missing" {
  return exists === true ? "ready" : "missing";
}

async function probeChoiceEventsSchema(
  sql: postgres.Sql,
): Promise<{ status: "ready" } | { status: "unreachable"; reason: string } | { status: "schema_missing"; reason: string }> {
  try {
    await sql`select 1`;
  } catch (error) {
    return { status: "unreachable", reason: error instanceof Error ? error.message : "connect failed" };
  }
  try {
    const rows = await sql<{ exists: boolean }[]>`
      select exists (
        select 1
        from information_schema.tables
        where table_schema = 'public'
          and table_name = 'teal_choice_events'
      ) as exists
    `;
    if (interpretChoiceEventsSchemaProbe(rows[0]?.exists) === "ready") {
      return { status: "ready" };
    }
    return {
      status: "schema_missing",
      reason: "database reachable but teal_choice_events is not installed",
    };
  } catch (error) {
    return {
      status: "schema_missing",
      reason: error instanceof Error ? error.message : "schema probe failed",
    };
  }
}

test("schema probe treats a missing table as not-installed, not a failure", () => {
  assert.equal(interpretChoiceEventsSchemaProbe(true), "ready");
  assert.equal(interpretChoiceEventsSchemaProbe(false), "missing");
  assert.equal(interpretChoiceEventsSchemaProbe(null), "missing");
  assert.equal(interpretChoiceEventsSchemaProbe(undefined), "missing");
  assert.equal(resolveChoiceTestDatabaseUrl(""), DEFAULT_TEST_DATABASE_URL);
  assert.equal(resolveChoiceTestDatabaseUrl("postgres://custom/db"), "postgres://custom/db");
});

test("postgres unique index is tenant-safe and retries do not duplicate", async (t) => {
  const url = resolveChoiceTestDatabaseUrl();
  const client = postgres(url, { max: 1, prepare: false });
  const probe = await probeChoiceEventsSchema(client);
  if (probe.status === "unreachable") {
    await client.end({ timeout: 2 });
    t.skip(`Postgres unreachable: ${probe.reason}`);
    return;
  }
  if (probe.status === "schema_missing") {
    await client.end({ timeout: 2 });
    t.skip(probe.reason);
    return;
  }

  const db = drizzle(client, { schema });
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const userA = `teal-choice-a-${suffix}`;
  const userB = `teal-choice-b-${suffix}`;
  const channelA = `teal-choice-ca-${suffix}`;
  const channelB = `teal-choice-cb-${suffix}`;
  const videoA = `teal-choice-va-${suffix}`;
  const videoB = `teal-choice-vb-${suffix}`;

  try {
    await db.insert(schema.users).values([
      { id: userA, email: `${userA}@example.test` },
      { id: userB, email: `${userB}@example.test` },
    ]);
    await db.insert(schema.channels).values([
      { id: channelA, userId: userA, youtubeChannelId: `yt-${userA}`, title: "A" },
      { id: channelB, userId: userB, youtubeChannelId: `yt-${userB}`, title: "B" },
    ]);
    await db.insert(schema.videos).values([
      { id: videoA, userId: userA, channelId: channelA, topicInput: "topic a" },
      { id: videoB, userId: userB, channelId: channelB, topicInput: "topic b" },
    ]);

    const draftsA = eventsForPackageCut({
      videoId: videoA,
      packages: packages.map((item, i) => ({ ...item, id: `${videoA}-pkg-${i}` })),
    });
    const first = await persistTealChoiceEvents(draftsA, { userId: userA, channelId: channelA }, db);
    const second = await persistTealChoiceEvents(draftsA, { userId: userA, channelId: channelA }, db);
    assert.ok(first.every((row) => !row.duplicate));
    assert.ok(second.every((row) => row.duplicate));
    assert.ok(first.length > 0);

    await persistTealChoiceEvents(
      [eventForPackageUsed({ videoId: videoA, youtubeVideoId: "yt-live-a" })],
      { userId: userA, channelId: channelA },
      db,
    );
    await persistTealChoiceEvents(
      [eventForPackageUsed({ videoId: videoB, youtubeVideoId: "yt-live-b" })],
      { userId: userB, channelId: channelB },
      db,
    );

    const sink = postgresChoiceSink(db);
    const listedA = await listTealChoiceEventsForChannel(sink, channelA, { userId: userA });
    const listedB = await listTealChoiceEventsForChannel(sink, channelB, { userId: userB });
    const leaked = await listTealChoiceEventsForChannel(sink, channelA, { userId: userB });
    assert.ok(listedA.length > 0);
    assert.ok(listedB.length > 0);
    assert.equal(leaked.length, 0);
    assert.ok(listedA.every((row) => row.channelId === channelA && row.userId === userA));
    assert.ok(listedB.every((row) => row.channelId === channelB && row.userId === userB));
    assert.ok(listedA.every((row) => row.payloadJson.ctr === undefined));
    assert.ok(listedA.some((row) => row.type === "package_used" && row.payloadJson.youtubeVideoId === "yt-live-a"));
    const occurred = listedA.map((row) => row.occurredAt.getTime());
    assert.deepEqual(
      occurred,
      [...occurred].sort((a, b) => b - a),
    );
  } finally {
    await db
      .delete(schema.tealChoiceEvents)
      .where(or(eq(schema.tealChoiceEvents.userId, userA), eq(schema.tealChoiceEvents.userId, userB)));
    await db.delete(schema.videos).where(eq(schema.videos.id, videoA));
    await db.delete(schema.videos).where(eq(schema.videos.id, videoB));
    await db.delete(schema.channels).where(eq(schema.channels.id, channelA));
    await db.delete(schema.channels).where(eq(schema.channels.id, channelB));
    await db.delete(schema.users).where(eq(schema.users.id, userA));
    await db.delete(schema.users).where(eq(schema.users.id, userB));
    await client.end({ timeout: 2 });
  }
});

test("postgres per-channel choice-loop reads stay tenant-safe and omit lesson metrics", async (t) => {
  const url = resolveChoiceTestDatabaseUrl();
  const client = postgres(url, { max: 1, prepare: false });
  const probe = await probeChoiceEventsSchema(client);
  if (probe.status === "unreachable") {
    await client.end({ timeout: 2 });
    t.skip(`Postgres unreachable: ${probe.reason}`);
    return;
  }
  if (probe.status === "schema_missing") {
    await client.end({ timeout: 2 });
    t.skip(probe.reason);
    return;
  }

  const db = drizzle(client, { schema });
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const userA = `teal-read-a-${suffix}`;
  const userB = `teal-read-b-${suffix}`;
  const channelA = `teal-read-ca-${suffix}`;
  const channelB = `teal-read-cb-${suffix}`;
  const videosA = Array.from({ length: MIN_LESSON_EVIDENCE }, (_, i) => `teal-read-va-${suffix}-${i}`);
  const videosB = Array.from({ length: MIN_LESSON_EVIDENCE }, (_, i) => `teal-read-vb-${suffix}-${i}`);
  const slotPackages = [
    { slot: "a" as const, title: "Payoff title", job: "browse" as const, recommended: true },
    { slot: "b" as const, title: "Search title", job: "search" as const, recommended: false },
  ];

  try {
    await db.insert(schema.users).values([
      { id: userA, email: `${userA}@example.test` },
      { id: userB, email: `${userB}@example.test` },
    ]);
    await db.insert(schema.channels).values([
      { id: channelA, userId: userA, youtubeChannelId: `yt-${userA}`, title: "A" },
      { id: channelB, userId: userB, youtubeChannelId: `yt-${userB}`, title: "B" },
    ]);
    await db.insert(schema.videos).values([
      ...videosA.map((id) => ({ id, userId: userA, channelId: channelA, topicInput: "topic a" })),
      ...videosB.map((id) => ({ id, userId: userB, channelId: channelB, topicInput: "topic b" })),
    ]);

    for (const videoId of videosA) {
      const cut = slotPackages.map((item) => ({
        ...item,
        id: `${videoId}-${item.slot}`,
        chosen: item.slot === "b",
      }));
      // Produce's default is a system row; the creator then picks the package themselves.
      await persistTealChoiceEvents(
        [
          ...eventsForPackageCut({ videoId, packages: cut }),
          eventForPackageChoice({ videoId, pkg: cut.find((item) => item.chosen)! }),
        ],
        { userId: userA, channelId: channelA },
        db,
      );
    }
    for (const videoId of videosB) {
      const cut = slotPackages.map((item) => ({
        ...item,
        id: `${videoId}-${item.slot}`,
        chosen: item.slot === "a",
      }));
      // Produce's default is a system row; the creator then picks the package themselves.
      await persistTealChoiceEvents(
        [
          ...eventsForPackageCut({ videoId, packages: cut }),
          eventForPackageChoice({ videoId, pkg: cut.find((item) => item.chosen)! }),
        ],
        { userId: userB, channelId: channelB },
        db,
      );
    }

    await db.insert(schema.lessons).values(
      videosA.map((videoId) => ({
        channelId: channelA,
        videoId,
        kind: "packaging" as const,
        belief: "Owned lesson belief must not be copied into choice events",
        evidenceN: 8,
        confidence: "medium" as const,
        applied: true,
        ctrDelta: "1.20",
        holdDelta: "6",
      })),
    );
    await db.insert(schema.interventions).values(
      videosA.flatMap((videoId) => [
        { videoId, stage: "recommended" as const, block: "package" as const, actor: "system" as const },
        { videoId, stage: "chose" as const, block: "package" as const, actor: "user" as const },
      ]),
    );

    const off = await loadChannelChoiceLoopFromDb(channelA, false, db);
    assert.equal(off.events.length, 0);
    assert.equal(off.outcomes.length, 0);

    const loadedA = await loadChannelChoiceLoopFromDb(channelA, true, db);
    const loadedB = await loadChannelChoiceLoopFromDb(channelB, true, db);
    assert.ok(loadedA.events.length > 0);
    assert.ok(loadedA.events.every((row) => row.channelId === channelA));
    assert.ok(loadedB.events.every((row) => row.channelId === channelB));
    assert.ok(loadedA.outcomes.every((row) => videosA.includes(row.videoId)));
    assert.ok(loadedA.outcomes.every((row) => row.appliedLesson === true && row.recommendChoose === true));
    assert.ok(!JSON.stringify(loadedA.outcomes).includes("ctr"));
    assert.ok(!JSON.stringify(loadedA.outcomes).includes("hold"));

    const claimsA = readChannelChoiceLoop({
      channelId: channelA,
      memoryOn: true,
      events: loadedA.events,
      outcomes: loadedA.outcomes,
    });
    const claimsB = readChannelChoiceLoop({
      channelId: channelB,
      memoryOn: true,
      events: loadedB.events,
      outcomes: loadedB.outcomes,
    });
    assert.match(claimsA.find((claim) => claim.id === "choice:title-slot")?.text ?? "", /search/);
    assert.match(claimsB.find((claim) => claim.id === "choice:title-slot")?.text ?? "", /browse/);
    assert.ok(claimsA.some((claim) => claim.id === "choice:outcome-join"));
    assert.ok(!claimsB.some((claim) => claim.id === "choice:outcome-join"));
    assert.ok(claimsA.every((claim) => !/CTR\s*[=:]?\s*[+\d]/i.test(claim.text)));
  } finally {
    await db.delete(schema.tealChoiceEvents).where(or(eq(schema.tealChoiceEvents.userId, userA), eq(schema.tealChoiceEvents.userId, userB)));
    await db.delete(schema.lessons).where(eq(schema.lessons.channelId, channelA));
    await db.delete(schema.interventions).where(or(eq(schema.interventions.videoId, videosA[0]!), eq(schema.interventions.videoId, videosA[1]!)));
    for (const videoId of [...videosA, ...videosB]) {
      await db.delete(schema.interventions).where(eq(schema.interventions.videoId, videoId));
      await db.delete(schema.videos).where(eq(schema.videos.id, videoId));
    }
    await db.delete(schema.channels).where(or(eq(schema.channels.id, channelA), eq(schema.channels.id, channelB)));
    await db.delete(schema.users).where(or(eq(schema.users.id, userA), eq(schema.users.id, userB)));
    await client.end({ timeout: 2 });
  }
});

test("postgres schema probe distinguishes reachable DB from a missing table", async (t) => {
  const url = resolveChoiceTestDatabaseUrl();
  const client = postgres(url, { max: 1, prepare: false });
  try {
    const probe = await probeChoiceEventsSchema(client);
    if (probe.status === "unreachable") {
      t.skip(`Postgres unreachable: ${probe.reason}`);
      return;
    }
    const missing = await client<{ exists: boolean }[]>`
      select exists (
        select 1
        from information_schema.tables
        where table_schema = 'public'
          and table_name = 'teal_choice_events_does_not_exist'
      ) as exists
    `;
    assert.equal(interpretChoiceEventsSchemaProbe(missing[0]?.exists), "missing");
    if (probe.status === "ready") {
      assert.equal(interpretChoiceEventsSchemaProbe(true), "ready");
    } else {
      assert.equal(probe.status, "schema_missing");
    }
  } finally {
    await client.end({ timeout: 2 });
  }
});
