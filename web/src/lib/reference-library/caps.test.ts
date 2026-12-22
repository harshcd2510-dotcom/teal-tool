import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { createCollection, saveReference } from "@/lib/reference-library/store";
import { ReferenceLibraryError } from "@/lib/reference-library/errors";
import { LIBRARY_CHANNEL_CAP, LIBRARY_DAILY_CHANNEL_ADDS } from "@/lib/reference-library/types";
import { removeReference } from "@/lib/reference-library/store";
import { pacificDay } from "@/lib/youtube/quota";

const users: string[] = [];

async function seedUser() {
  const id = crypto.randomUUID();
  await getDb().insert(schema.users).values({ id, email: `caps-${id.slice(0, 8)}@teal.test` });
  users.push(id);
  return id;
}

/** Channel items created at `createdAt`, bypassing the caps under test. */
async function seedChannels(userId: string, count: number, createdAt: Date) {
  const rows = Array.from({ length: count }, (_, i) => {
    const youtubeId = `UC${crypto.randomUUID().replace(/-/g, "").slice(0, 22)}`;
    return {
      userId,
      kind: "channel" as const,
      url: `https://www.youtube.com/channel/${youtubeId}`,
      youtubeId,
      canonicalKey: `channel:${youtubeId}-${i}`,
      createdAt,
      updatedAt: createdAt,
    };
  });
  await getDb().insert(schema.referenceItems).values(rows);
}

const newChannelUrl = () => `https://www.youtube.com/channel/UC${crypto.randomUUID().replace(/-/g, "").slice(0, 22)}`;

function isCapped(error: unknown) {
  return error instanceof ReferenceLibraryError && error.code === "capped";
}

let collectionFor: (userId: string) => Promise<string>;
before(() => {
  collectionFor = async (userId) => (await createCollection(getDb(), userId, "Chess")).id;
});

after(async () => {
  for (const id of users) await getDb().delete(schema.users).where(eq(schema.users.id, id));
});

test("caps are the approved numbers", () => {
  assert.equal(LIBRARY_CHANNEL_CAP, 300);
  assert.equal(LIBRARY_DAILY_CHANNEL_ADDS, 30);
});

test("300th channel ok, 301st capped", async () => {
  const userId = await seedUser();
  const collectionId = await collectionFor(userId);
  await seedChannels(userId, 299, new Date(Date.now() - 3 * 86_400_000));
  await saveReference(getDb(), userId, { kind: "channel", url: newChannelUrl(), collectionId });
  await assert.rejects(() => saveReference(getDb(), userId, { kind: "channel", url: newChannelUrl(), collectionId }), (error) => {
    assert.ok(isCapped(error));
    assert.equal((error as Error).message, "You're tracking 300 channels, the most for now. Remove one to add another.");
    return true;
  });
});

test("30 new per Pacific day", async () => {
  const userId = await seedUser();
  const collectionId = await collectionFor(userId);
  await getDb().insert(schema.libraryAddUsage).values({ userId, day: pacificDay(new Date()), count: 30 });
  await assert.rejects(() => saveReference(getDb(), userId, { kind: "channel", url: newChannelUrl(), collectionId }), (error) => {
    assert.ok(isCapped(error));
    assert.equal((error as Error).message, "That's 30 new channels today. Add more tomorrow.");
    return true;
  });

  const other = await seedUser();
  const otherCollection = await collectionFor(other);
  await seedChannels(other, 30, new Date(Date.now() - 2 * 86_400_000));
  await saveReference(getDb(), other, { kind: "channel", url: newChannelUrl(), collectionId: otherCollection });
});

test("re-adding an existing channel is free", async () => {
  const userId = await seedUser();
  const chess = await collectionFor(userId);
  const url = newChannelUrl();
  await saveReference(getDb(), userId, { kind: "channel", url, collectionId: chess });
  await getDb().insert(schema.libraryAddUsage).values({ userId, day: pacificDay(new Date()), count: 30 }).onConflictDoUpdate({
    target: [schema.libraryAddUsage.userId, schema.libraryAddUsage.day],
    set: { count: 30 },
  });
  const ai = (await createCollection(getDb(), userId, "AI")).id;
  const item = await saveReference(getDb(), userId, { kind: "channel", url, collectionId: ai });
  assert.ok(item.id);
});

test("removing channels does not hand back today's adds", async () => {
  const userId = await seedUser();
  const collectionId = await collectionFor(userId);
  const added = [];
  for (let i = 0; i < LIBRARY_DAILY_CHANNEL_ADDS; i += 1) {
    added.push(await saveReference(getDb(), userId, { kind: "channel", url: newChannelUrl(), collectionId }));
  }
  for (const item of added) await removeReference(getDb(), userId, item.id);
  await assert.rejects(() => saveReference(getDb(), userId, { kind: "channel", url: newChannelUrl(), collectionId }), isCapped);
});

test("double-submit of the same new channel saves once and both succeed", async () => {
  const userId = await seedUser();
  const collectionId = await collectionFor(userId);
  const url = newChannelUrl();
  const saved = await Promise.all(
    Array.from({ length: 6 }, () => saveReference(getDb(), userId, { kind: "channel", url, collectionId })),
  );
  assert.equal(new Set(saved.map((item) => item.id)).size, 1);
});
