import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  MY_CHANNELS_NAME,
  addConnectedChannelToMyChannels,
  addToMyChannels,
  ensureMyChannels,
  prepareMyChannels,
  verifiedMyChannelYoutubeId,
} from "@/lib/reference-library/my-channels";
import {
  createCollection,
  deleteCollection,
  listCollections,
  listLibrary,
  removeFromCollection,
  renameCollection,
} from "@/lib/reference-library/store";
import { ReferenceLibraryError } from "@/lib/reference-library/errors";
import { disconnectYouTube } from "@/lib/youtube/disconnect";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const extraUsers: string[] = [];

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  for (const id of extraUsers) await getDb().delete(schema.users).where(eq(schema.users.id, id));
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

async function freshUser() {
  const id = crypto.randomUUID();
  await getDb().insert(schema.users).values({ id, email: `mych-${id.slice(0, 8)}@teal.test` });
  extraUsers.push(id);
  return id;
}

const channelUrl = () => `https://www.youtube.com/channel/UC${crypto.randomUUID().replace(/-/g, "").slice(0, 22)}`;

function code(expected: ReferenceLibraryError["code"], message?: string) {
  return (error: unknown) => {
    assert.ok(error instanceof ReferenceLibraryError);
    assert.equal(error.code, expected);
    if (message) assert.equal(error.message, message);
    return true;
  };
}

test("ensure is idempotent", async () => {
  const userId = await freshUser();
  const [a, b] = await Promise.all([ensureMyChannels(getDb(), userId), ensureMyChannels(getDb(), userId)]);
  assert.equal(a.id, b.id);
  assert.equal(a.name, MY_CHANNELS_NAME);
  assert.equal(a.role, "my_channels");
  const rows = await listCollections(getDb(), userId);
  assert.equal(rows.length, 1);
});

test("my channels name is reserved", async () => {
  const userId = await freshUser();
  await ensureMyChannels(getDb(), userId);
  await assert.rejects(() => createCollection(getDb(), userId, "my CHANNELS"), code("conflict", "That name is reserved for your channels."));
  const chess = await createCollection(getDb(), userId, "Chess");
  await assert.rejects(() => renameCollection(getDb(), userId, chess.id, "My channels"), code("conflict", "That name is reserved for your channels."));
});

test("my channels cannot be renamed or deleted", async () => {
  const userId = await freshUser();
  const mine = await ensureMyChannels(getDb(), userId);
  await assert.rejects(() => renameCollection(getDb(), userId, mine.id, "Main"), code("forbidden"));
  await assert.rejects(() => deleteCollection(getDb(), userId, mine.id), code("forbidden"));
});

test("cap 5", async () => {
  const userId = await freshUser();
  for (let i = 0; i < 5; i += 1) await addToMyChannels(getDb(), userId, channelUrl());
  await assert.rejects(() => addToMyChannels(getDb(), userId, channelUrl()), code("capped", "My channels holds 5. Remove one first."));
});

test("pinned first", async () => {
  const userId = await freshUser();
  await createCollection(getDb(), userId, "Chess");
  await ensureMyChannels(getDb(), userId);
  const rows = await listCollections(getDb(), userId);
  assert.equal(rows[0]?.role, "my_channels");
  assert.equal(rows[1]?.name, "Chess");
});

test("an older topic collection named My channels is adopted, not duplicated", async () => {
  const userId = await freshUser();
  const old = await createCollection(getDb(), userId, "Videos to study");
  await getDb().update(schema.referenceCollections).set({ name: "My channels" }).where(eq(schema.referenceCollections.id, old.id));
  const mine = await ensureMyChannels(getDb(), userId);
  assert.equal(mine.id, old.id);
  assert.equal(mine.role, "my_channels");
});

test("verified follows the live connection", async () => {
  const realId = `UC${crypto.randomUUID().replace(/-/g, "").slice(0, 22)}`;
  await getDb().update(schema.channels).set({ youtubeChannelId: realId }).where(eq(schema.channels.id, fixtures.channelA.id));
  const [channel] = await getDb().select().from(schema.channels).where(eq(schema.channels.id, fixtures.channelA.id));
  assert.equal(await verifiedMyChannelYoutubeId(getDb(), fixtures.userA.id), channel.youtubeChannelId);
  await addConnectedChannelToMyChannels(getDb(), fixtures.userA.id, channel.youtubeChannelId);
  await disconnectYouTube(fixtures.userA.id, { revoke: async () => true });
  assert.equal(await verifiedMyChannelYoutubeId(getDb(), fixtures.userA.id), null);
  const library = await listLibrary(getDb(), fixtures.userA.id);
  assert.ok(library.items.some((item) => item.youtubeId === channel.youtubeChannelId), "stays in My channels");
});

test("connect adds the channel to My channels", async () => {
  const userId = await freshUser();
  const youtubeId = `UC${crypto.randomUUID().replace(/-/g, "").slice(0, 22)}`;
  await addConnectedChannelToMyChannels(getDb(), userId, youtubeId);
  const [first] = await getDb().select().from(schema.referenceItems).where(eq(schema.referenceItems.userId, userId));
  await addConnectedChannelToMyChannels(getDb(), userId, youtubeId);
  const [second] = await getDb().select().from(schema.referenceItems).where(eq(schema.referenceItems.userId, userId));
  assert.equal(second?.updatedAt.getTime(), first?.updatedAt.getTime(), "a repeat add writes nothing");
  const mine = await ensureMyChannels(getDb(), userId);
  const library = await listLibrary(getDb(), userId);
  const items = library.items.filter((item) => item.collectionIds.includes(mine.id));
  assert.deepEqual(items.map((item) => item.youtubeId), [youtubeId]);
});

test("a connected channel the creator removed from My channels stays removed", async () => {
  const userId = await freshUser();
  const youtubeId = `UC${crypto.randomUUID().replace(/-/g, "").slice(0, 22)}`;
  await getDb().insert(schema.channels).values({ userId, youtubeChannelId: youtubeId, title: "Mine" });
  await prepareMyChannels(getDb(), userId);
  const mine = await ensureMyChannels(getDb(), userId);
  const inMine = async () =>
    (await listLibrary(getDb(), userId)).items.filter((item) => item.collectionIds.includes(mine.id));
  const [item] = await inMine();
  assert.equal(item?.youtubeId, youtubeId, "first visit adds the connected channel");
  await removeFromCollection(getDb(), userId, item!.id, mine.id);
  await prepareMyChannels(getDb(), userId);
  assert.equal((await inMine()).length, 0, "a later visit does not add it back");
});
