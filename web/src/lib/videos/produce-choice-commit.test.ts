import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { listTealChoiceEventsForChannel, walkLineage } from "@/lib/intelligence/teal-choice-events";
import { postgresChoiceSink } from "@/lib/intelligence/teal-choice-record";
import {
  produceChoiceRecordKind,
  recordProduceChoiceEventsIfCommitted,
  shouldRecordProduceChoiceEvents,
} from "./produce-choice-commit.ts";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  await cleanup();
});

test("records generated/selected packages only after the winning worker commits", () => {
  assert.equal(produceChoiceRecordKind("committed", "thumbnail"), "packages");
  assert.equal(produceChoiceRecordKind("committed", "script"), "hook");
  assert.equal(shouldRecordProduceChoiceEvents("committed", "thumbnail"), true);
  assert.equal(shouldRecordProduceChoiceEvents("committed", "script"), true);
  assert.equal(shouldRecordProduceChoiceEvents("stale_owner", "thumbnail"), false);
  assert.equal(shouldRecordProduceChoiceEvents("stale_owner", "script"), false);
  assert.equal(shouldRecordProduceChoiceEvents("missing", "thumbnail"), false);
});

test("research/edit/kit commits do not emit package-cut choice events", () => {
  assert.equal(produceChoiceRecordKind("committed", "research"), null);
  assert.equal(produceChoiceRecordKind("committed", "edit"), null);
  assert.equal(produceChoiceRecordKind("committed", "kit"), null);
});

test("progressive thumbnail then script keeps hook lineage to the persisted package proposal", async () => {
  const db = getDb();
  const [video] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      topicInput: `Choice lineage ${crypto.randomUUID()}`,
      kind: "next",
      status: "producing",
    })
    .returning({ id: schema.videos.id });
  assert.ok(video);

  const insertedPackages = await db
    .insert(schema.packages)
    .values([
      {
        videoId: video.id,
        slot: "a",
        title: "Payoff title",
        job: "browse",
        recommended: true,
        chosen: true,
      },
      {
        videoId: video.id,
        slot: "b",
        title: "Search title",
        job: "search",
        recommended: false,
        chosen: false,
      },
    ])
    .returning({ id: schema.packages.id, slot: schema.packages.slot });

  const [hookSection] = await db
    .insert(schema.sections)
    .values({
      videoId: video.id,
      idx: 0,
      startLabel: "0:00",
      estS: 8,
      title: "Open with the promise",
      talkingPoints: "Say the payoff first.",
      fullScript: "Look, if you want the payoff you have to say it first.",
      visualCue: "Face to camera",
    })
    .returning({ id: schema.sections.id, title: schema.sections.title });
  assert.ok(hookSection);
  assert.ok(insertedPackages.length >= 1);

  await recordProduceChoiceEventsIfCommitted("committed", "thumbnail", video.id, fixtures.userA.id);
  await recordProduceChoiceEventsIfCommitted("committed", "script", video.id, fixtures.userA.id);

  const events = await listTealChoiceEventsForChannel(postgresChoiceSink(db), fixtures.channelA.id, {
    videoId: video.id,
  });
  const packageGenerated = events.find(
    (event) => event.type === "artifact_generated" && event.artifactKind === "package",
  );
  const hookGenerated = events.find(
    (event) => event.type === "artifact_generated" && event.artifactKind === "hook",
  );
  assert.ok(packageGenerated, "package proposal must be recorded after thumbnail");
  assert.ok(hookGenerated, "hook must be recorded after script");
  assert.equal(hookGenerated.proposalEventId, packageGenerated.id);
  assert.ok(events.some((event) => event.id === hookGenerated.proposalEventId));

  const chain = walkLineage(events, hookGenerated.id);
  assert.equal(chain[0]?.id, hookGenerated.id);
  assert.ok(chain.some((event) => event.id === packageGenerated.id));
  assert.equal(events.filter((event) => event.type === "artifact_generated" && event.artifactKind === "package").length, 1);

  await db.delete(schema.videos).where(eq(schema.videos.id, video.id));
});

test("stale_owner commit does not write choice events", async () => {
  const db = getDb();
  const [video] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      topicInput: `Stale choice ${crypto.randomUUID()}`,
      kind: "next",
      status: "producing",
    })
    .returning({ id: schema.videos.id });
  assert.ok(video);
  await db.insert(schema.packages).values({
    videoId: video.id,
    slot: "a",
    title: "Payoff title",
    job: "browse",
    recommended: true,
    chosen: true,
  });

  await recordProduceChoiceEventsIfCommitted("stale_owner", "thumbnail", video.id, fixtures.userA.id);
  const events = await listTealChoiceEventsForChannel(postgresChoiceSink(db), fixtures.channelA.id, {
    videoId: video.id,
  });
  assert.equal(events.length, 0);
  await db.delete(schema.videos).where(eq(schema.videos.id, video.id));
});
