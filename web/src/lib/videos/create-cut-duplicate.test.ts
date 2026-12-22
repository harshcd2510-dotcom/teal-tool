import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { createCompleteCut, createVideoProject } from "@/lib/videos/create-cut";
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

test("createCompleteCut reuses recent identical topic within duplicate window", async () => {
  const topic = "Duplicate produce window topic";
  const db = getDb();
  const [seeded] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      topicInput: topic,
      kind: "next",
      status: "cut_ready",
      createdAt: new Date(),
    })
    .returning({ id: schema.videos.id });

  const result = await createCompleteCut({
    channelId: fixtures.channelA.id,
    userId: fixtures.userA.id,
    topic,
    kind: "next",
  });

  assert.deepEqual(result, { videoId: seeded.id, reused: true });
});

test("createCompleteCut does not dedupe partial_tool submissions", async () => {
  const topic = `Partial tool topic ${crypto.randomUUID()}`;
  const db = getDb();

  await db.insert(schema.videos).values({
    userId: fixtures.userA.id,
    channelId: fixtures.channelA.id,
    topicInput: topic,
    kind: "partial_tool",
    status: "cut_ready",
    createdAt: new Date(),
  });

  const beforeCount = (
    await db
      .select({ id: schema.videos.id })
      .from(schema.videos)
      .where(eq(schema.videos.topicInput, topic))
  ).length;

  const result = await createCompleteCut({
    channelId: fixtures.channelA.id,
    userId: fixtures.userA.id,
    topic,
    kind: "partial_tool",
  });

  assert.notEqual(result.reused, true);
  const afterCount = (
    await db
      .select({ id: schema.videos.id })
      .from(schema.videos)
      .where(eq(schema.videos.topicInput, topic))
  ).length;
  assert.equal(afterCount, beforeCount + 1);
});

test("same topic with new notes creates a separate project", async () => {
  const topic = `Notes fork topic ${crypto.randomUUID()}`;
  const first = await createVideoProject({
    channelId: fixtures.channelA.id,
    userId: fixtures.userA.id,
    topic,
    notes: "first take",
    kind: "next",
  });
  const second = await createVideoProject({
    channelId: fixtures.channelA.id,
    userId: fixtures.userA.id,
    topic,
    notes: "second take with more detail",
    kind: "next",
  });
  assert.notEqual(second.videoId, first.videoId);
  assert.notEqual(second.reused, true);
});

test("same topic with new context files creates a separate project", async () => {
  const topic = `File fork topic ${crypto.randomUUID()}`;
  const first = await createVideoProject({
    channelId: fixtures.channelA.id,
    userId: fixtures.userA.id,
    topic,
    kind: "next",
    contextAttachments: [
      {
        kind: "text",
        filename: "brief.txt",
        contentType: "text/plain",
        sizeBytes: 12,
        r2Key: "context/a/batch-1/brief.txt-1",
        textExcerpt: "one",
        stored: true,
      },
    ],
  });
  const second = await createVideoProject({
    channelId: fixtures.channelA.id,
    userId: fixtures.userA.id,
    topic,
    kind: "next",
    contextAttachments: [
      {
        kind: "text",
        filename: "outline.md",
        contentType: "text/markdown",
        sizeBytes: 40,
        r2Key: "context/a/batch-2/outline.md-1",
        textExcerpt: "two",
        stored: true,
      },
    ],
  });
  assert.notEqual(second.videoId, first.videoId);
  assert.notEqual(second.reused, true);
});

test("identical topic+notes+files within the window is reused", async () => {
  const topic = `Identical payload topic ${crypto.randomUUID()}`;
  const attachments = [
    {
      kind: "text" as const,
      filename: "brief.txt",
      contentType: "text/plain",
      sizeBytes: 12,
      r2Key: "context/a/batch-9/brief.txt-1",
      textExcerpt: "same",
      stored: true,
    },
  ];
  const first = await createVideoProject({
    channelId: fixtures.channelA.id,
    userId: fixtures.userA.id,
    topic,
    notes: "locked notes",
    kind: "next",
    contextAttachments: attachments,
  });
  const second = await createVideoProject({
    channelId: fixtures.channelA.id,
    userId: fixtures.userA.id,
    topic,
    notes: "locked notes",
    kind: "next",
    contextAttachments: [{ ...attachments[0]!, r2Key: "context/a/batch-10/brief.txt-1" }],
  });
  assert.equal(second.videoId, first.videoId);
  assert.equal(second.reused, true);
});

test("submitted Identity is frozen before engines and stays off after defaults change", async () => {
  const { saveIdentitySettings, loadIdentityForUser, getVideoIdentityOverride } = await import("@/lib/identity/store");
  const created = await createVideoProject({
    channelId: fixtures.channelA.id, userId: fixtures.userA.id,
    topic: `Identity snapshot ${crypto.randomUUID()}`, identityOn: false,
  });
  assert.equal((await getVideoIdentityOverride(created.videoId)).global, "force_off");
  await saveIdentitySettings(fixtures.userA.id, { globalOn: true });
  assert.equal((await loadIdentityForUser({ userId: fixtures.userA.id, videoId: created.videoId })).enabled?.global, false);
});

test("opposite Identity choices do not reuse the same Video", async () => {
  const input = { channelId: fixtures.channelA.id, userId: fixtures.userA.id, topic: `Identity duplicate ${crypto.randomUUID()}` };
  const off = await createVideoProject({ ...input, identityOn: false });
  const on = await createVideoProject({ ...input, identityOn: true });
  assert.notEqual(on.videoId, off.videoId);
  const again = await createVideoProject({ ...input, identityOn: true });
  assert.equal(again.videoId, on.videoId);
});

test("Library selections survive project creation and only identical selections reuse", async () => {
  const { createCollection, saveReference, listVideoLibraryEvidenceItems } = await import("@/lib/reference-library");
  const db = getDb();
  const collection = await createCollection(db, fixtures.userA.id, "Production references");
  const item = await saveReference(db, fixtures.userA.id, { kind: "note", notes: "library-proof", collectionId: collection.id });
  const input = { channelId: fixtures.channelA.id, userId: fixtures.userA.id, topic: `Library ${crypto.randomUUID()}` };
  const first = await createVideoProject(input);
  const attached = await createVideoProject({ ...input, libraryAttach: { itemIds: [], collectionIds: [collection.id] } });
  assert.notEqual(first.videoId, attached.videoId);
  assert.equal((await listVideoLibraryEvidenceItems(db, fixtures.userA.id, attached.videoId)).items[0]?.id, item.id);
  const repeat = await createVideoProject({ ...input, libraryAttach: { itemIds: [], collectionIds: [collection.id, collection.id] } });
  assert.equal(repeat.videoId, attached.videoId);
  assert.equal(repeat.reused, true);
});

test("Library engine context retrieves at most twelve from a large collection with Memory OFF", async () => {
  const { createCollection } = await import("@/lib/reference-library");
  const { loadEngineContext } = await import("@/lib/videos/engine-context");
  const db = getDb();
  const collection = await createCollection(db, fixtures.userA.id, "Large engine references");
  const ids = Array.from({ length: 30 }, () => crypto.randomUUID());
  await db.insert(schema.referenceItems).values(ids.map((id) => ({ id, userId: fixtures.userA.id, kind: "note" as const, notes: "library-proof" })));
  await db.insert(schema.referenceItemCollections).values(ids.map((itemId) => ({ itemId, collectionId: collection.id })));
  const created = await createVideoProject({ channelId: fixtures.channelA.id, userId: fixtures.userA.id, topic: `Library engine ${crypto.randomUUID()}`, libraryAttach: { itemIds: [], collectionIds: [collection.id] } });
  const ctx = await loadEngineContext(fixtures.channelA.id, fixtures.userA.id, { channelMemoryOn: false, videoId: created.videoId, topic: "library-proof" });
  const references = ctx.intelligence.claims.filter((claim) => claim.scope === "reference");
  assert.equal(references.length, 12);
  assert.ok(references.every((claim) => claim.text.includes("library-proof")));
  const noAttach = await loadEngineContext(fixtures.channelA.id, fixtures.userA.id, { channelMemoryOn: true, videoId: fixtures.videoA.id, topic: "library-proof" });
  assert.equal(noAttach.intelligence.claims.filter((claim) => claim.scope === "reference").length, 0);
});
