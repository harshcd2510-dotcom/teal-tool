import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import { acceptTealSuggestion, getIdentityField, loadIdentityForUser, promoteExplicitIdentityField } from "../identity/store.ts";
import { parseStyleReferences, STYLE_REFERENCES_KEY } from "../identity/style-references.ts";
import { autoPromoteLibraryToIdentity } from "./boundary.ts";
import { OwnedReferenceBoundaryError } from "./errors.ts";
import {
  promoteLibraryThumbnailToIdentity,
  refuseLibraryChannelPromoteToIdentity,
  refuseLibraryCollectionPromoteToIdentity,
} from "./promote-identity.ts";
import { createCollection, putPublicCache, removeReference, saveReference, type LibraryDb } from "./store.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
config({ path: join(root, ".env.local") });
config({ path: join(root, ".env") });
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgres://teal:teal@localhost:5432/teal";
}

let sqlClient: ReturnType<typeof postgres> | null = null;
let db: LibraryDb;
let dbSkipReason: string | null = null;
const userIds: string[] = [];

const REQUIRED_TABLES = [
  "reference_items",
  "reference_collections",
  "youtube_public_cache",
  "identity_fields",
] as const;

const CHANNEL_ID = "UCC4X0000000000000000001";
const PIN_ID = "c4PinThumb1";
const DISC_ID = "c4DscThumb1";

function isUnreachablePostgres(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const message = "message" in error ? String(error.message) : "";
  return (
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "EPIPE" ||
    /connect(ion)? (econnrefused|refused|timed out|timeout)/i.test(message) ||
    /getaddrinfo/i.test(message)
  );
}

function skipUnlessStoreReady(t: TestContext): boolean {
  if (dbSkipReason) {
    t.skip(dbSkipReason);
    return false;
  }
  return true;
}

async function seedUser(label: string) {
  const id = crypto.randomUUID();
  const email = `c4-${label}-${id.slice(0, 8)}@teal.test`;
  await db.insert(schema.users).values({ id, email, name: label });
  userIds.push(id);
  return id;
}

async function ownedCounts(userId: string) {
  const [channels, refs] = await Promise.all([
    db.select({ id: schema.channels.id }).from(schema.channels).where(eq(schema.channels.userId, userId)),
    db.select({ id: schema.identityRefs.id }).from(schema.identityRefs).where(eq(schema.identityRefs.userId, userId)),
  ]);
  return {
    channels: channels.length,
    identityRefs: refs.length,
  };
}

before(async () => {
  try {
    sqlClient = postgres(process.env.DATABASE_URL!, { max: 4, prepare: false });
    db = drizzle(sqlClient, { schema });
    const tables = await sqlClient<{ name: string }[]>`
      select tablename as name from pg_tables where schemaname = 'public'
    `;
    const names = new Set(tables.map((row) => row.name));
    const missing = REQUIRED_TABLES.filter((name) => !names.has(name));
    if (missing.length > 0) {
      dbSkipReason = `C4 tables missing (${missing.join(", ")}). Run npm run db:migrate.`;
    }
  } catch (error) {
    dbSkipReason = isUnreachablePostgres(error)
      ? "Postgres unreachable"
      : `C4 promote setup failed: ${error instanceof Error ? error.message : String(error)}`;
  }
});

after(async () => {
  if (sqlClient && userIds.length > 0) {
    for (const id of userIds) {
      await db.delete(schema.users).where(eq(schema.users.id, id));
    }
  }
  if (sqlClient) await sqlClient.end({ timeout: 5 });
  const { endDb } = await import("../db/index.ts");
  await endDb();
});

test("ID20/RL25 auto-promote, channel, and collection throw", () => {
  assert.throws(() => autoPromoteLibraryToIdentity({ collectionId: "all" }), OwnedReferenceBoundaryError);
  assert.throws(() => refuseLibraryChannelPromoteToIdentity(), OwnedReferenceBoundaryError);
  assert.throws(() => refuseLibraryCollectionPromoteToIdentity(), OwnedReferenceBoundaryError);
});

test("ID18/RL26 explicit pin thumb writes Identity style_references as creator_set", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("pin");
  const before = await ownedCounts(userId);
  const collection = await createCollection(db, userId, "Chess C4");
  const pin = await saveReference(db, userId, {
    kind: "video",
    url: `https://youtu.be/${PIN_ID}`,
    title: "Proof-first endgame",
    collectionId: collection.id,
  });
  await putPublicCache(db, {
    youtubeId: PIN_ID,
    kind: "video",
    title: "Proof-first endgame",
    thumbUrl: `https://i.ytimg.com/vi/${PIN_ID}/hqdefault.jpg`,
    channelYoutubeId: CHANNEL_ID,
  });
  const result = await promoteLibraryThumbnailToIdentity(db, { userId, itemId: pin.id });
  assert.equal(result.ok, true);
  const field = await getIdentityField(userId, "creative_thumb", STYLE_REFERENCES_KEY);
  assert.equal(field?.provenance, "creator_set");
  const refs = parseStyleReferences(field?.value ?? null);
  assert.equal(refs.length, 1);
  assert.equal(refs[0]?.youtubeId, PIN_ID);
  assert.match(refs[0]?.thumbUrl ?? "", /hqdefault/);
  const identity = await loadIdentityForUser({ userId });
  assert.ok(identity.cards?.some((card) => card.key === STYLE_REFERENCES_KEY));
  const after = await ownedCounts(userId);
  assert.deepEqual(after, before);
});

test("ID19 discovered thumb from a tracked channel promotes; channel item refuses", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("disc");
  const collection = await createCollection(db, userId, "AI C4");
  const channel = await saveReference(db, userId, {
    kind: "channel",
    url: `https://www.youtube.com/channel/${CHANNEL_ID}`,
    collectionId: collection.id,
  });
  await putPublicCache(db, {
    youtubeId: DISC_ID,
    kind: "video",
    title: "Discovered packaging",
    thumbUrl: `https://i.ytimg.com/vi/${DISC_ID}/maxresdefault.jpg`,
    channelYoutubeId: CHANNEL_ID,
  });
  await assert.rejects(
    () => promoteLibraryThumbnailToIdentity(db, { userId, itemId: channel.id }),
    OwnedReferenceBoundaryError,
  );
  assert.equal(await getIdentityField(userId, "creative_thumb", STYLE_REFERENCES_KEY), null);
  const promoted = await promoteLibraryThumbnailToIdentity(db, { userId, youtubeId: DISC_ID });
  assert.equal(promoted.ok, true);
  const refs = parseStyleReferences(
    (await getIdentityField(userId, "creative_thumb", STYLE_REFERENCES_KEY))?.value ?? null,
  );
  assert.equal(refs[0]?.source, "library_discovered");
  assert.equal(refs[0]?.youtubeId, DISC_ID);
});

test("ID20 collection-only and auto flags do not write Identity", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("auto");
  const collection = await createCollection(db, userId, "No auto Identity");
  await assert.rejects(
    () => promoteLibraryThumbnailToIdentity(db, { userId, collectionId: collection.id, auto: true }),
    OwnedReferenceBoundaryError,
  );
  await assert.rejects(
    () => promoteLibraryThumbnailToIdentity(db, { userId, collectionId: collection.id }),
    OwnedReferenceBoundaryError,
  );
  assert.equal(await getIdentityField(userId, "creative_thumb", STYLE_REFERENCES_KEY), null);
});

test("ID21/RL28 tenant cannot promote another user's pin", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userA = await seedUser("ten-a");
  const userB = await seedUser("ten-b");
  const collection = await createCollection(db, userB, "B only");
  const pin = await saveReference(db, userB, {
    kind: "video",
    url: "https://youtu.be/c4TenThumb1",
    collectionId: collection.id,
  });
  await putPublicCache(db, {
    youtubeId: "c4TenThumb1",
    kind: "video",
    thumbUrl: "https://i.ytimg.com/vi/c4TenThumb1/hqdefault.jpg",
  });
  await assert.rejects(() => promoteLibraryThumbnailToIdentity(db, { userId: userA, itemId: pin.id }));
  assert.equal(await getIdentityField(userA, "creative_thumb", STYLE_REFERENCES_KEY), null);
  assert.equal(await getIdentityField(userB, "creative_thumb", STYLE_REFERENCES_KEY), null);
});

test("ID24/RL29 pin delete does not strip Identity; same youtubeId is idempotent", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("survive");
  const collection = await createCollection(db, userId, "Keep Identity");
  const pin = await saveReference(db, userId, {
    kind: "video",
    url: "https://youtu.be/c4KeepThmb1",
    title: "Keep me",
    collectionId: collection.id,
  });
  await putPublicCache(db, {
    youtubeId: "c4KeepThmb1",
    kind: "video",
    title: "Keep me",
    thumbUrl: "https://i.ytimg.com/vi/c4KeepThmb1/hqdefault.jpg",
  });
  const first = await promoteLibraryThumbnailToIdentity(db, { userId, itemId: pin.id });
  const second = await promoteLibraryThumbnailToIdentity(db, { userId, youtubeId: "c4KeepThmb1" });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  await removeReference(db, userId, pin.id);
  const field = await getIdentityField(userId, "creative_thumb", STYLE_REFERENCES_KEY);
  const refs = parseStyleReferences(field?.value ?? null);
  assert.equal(refs.length, 1);
  assert.equal(refs[0]?.youtubeId, "c4KeepThmb1");
});

test("ID22 skip-YouTube user can promote without a channels row", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("skip-yt");
  const pin = await saveReference(db, userId, {
    kind: "video",
    url: "https://youtu.be/c4SkipThmb1",
    title: "Skip YouTube still Identity",
  });
  const result = await promoteLibraryThumbnailToIdentity(db, { userId, itemId: pin.id });
  assert.equal(result.ok, true);
  const channels = await db.select().from(schema.channels).where(eq(schema.channels.userId, userId));
  assert.equal(channels.length, 0);
});

test("promoteExplicitIdentityField refuses non-thumb keys; Teal cannot write style_references", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("guard");
  const refused = await promoteExplicitIdentityField({
    userId,
    card: "channel",
    key: "core_promise",
    value: "should not land from Library promote",
  });
  assert.equal(refused.ok, false);
  assert.equal(await getIdentityField(userId, "channel", "core_promise"), null);
  const teal = await acceptTealSuggestion({
    userId,
    card: "creative_thumb",
    key: STYLE_REFERENCES_KEY,
    value: encodedOrEmpty(),
  });
  assert.equal(teal.ok, false);
  assert.equal(await getIdentityField(userId, "creative_thumb", STYLE_REFERENCES_KEY), null);
});

function encodedOrEmpty() {
  return JSON.stringify([
    {
      youtubeId: "c4TealNo001",
      title: "Teal must not write this",
      thumbUrl: "https://i.ytimg.com/vi/c4TealNo001/hqdefault.jpg",
      url: "https://www.youtube.com/watch?v=c4TealNo001",
      source: "library_pin",
      itemId: null,
    },
  ]);
}
