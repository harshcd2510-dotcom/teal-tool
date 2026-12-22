import assert from "node:assert/strict";
import test, { after, before, mock } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { PackageDraft, ThumbnailDraft } from "@/lib/engines/types";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

// Needs the `videos_rescue_source_uidx` unique index (migration 0018). Against a database without it
// (e.g. `producer` before the founder applies 0018) these tests skip; run them with DATABASE_URL
// pointed at a database built by `npm run db:migrate`.

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let createRescuePack: (typeof import("./create-rescue-pack.ts"))["createRescuePack"];
let skipReason: string | false = false;

const engine = {
  calls: 0,
  gate: null as Promise<void> | null,
  fail: false,
};

const packages: PackageDraft[] = [
  { slot: "a", job: "browse", title: "A better package", why: "Clear payoff", recommended: true },
  { slot: "b", job: "search", title: "A search package", why: "Search intent", recommended: false },
  { slot: "c", job: "returning", title: "A returning package", why: "Creator context", recommended: false },
];

const thumbnails: ThumbnailDraft[] = packages.map((item) => ({
  slot: item.slot,
  promise: "Payoff",
  composition: "Graphic",
  textOnThumb: "PAYOFF",
  identity: "graphic_only",
  refKeys: [],
  genInstructions: "Spec",
  renderer: "deferred",
  renderStatus: "deferred",
}));

before(async () => {
  const db = getDb();
  const [index] = await db.execute<{ indexname: string }>(
    `select indexname from pg_indexes where tablename = 'videos' and indexname = 'videos_rescue_source_uidx'`,
  );
  if (!index) {
    skipReason = "videos_rescue_source_uidx missing (apply migration 0018 with npm run db:migrate)";
    return;
  }
  ({ fixtures, cleanup } = await seedTestFixtures());

  const realEngines = await import("@/lib/engines");
  mock.module("@/lib/engines", {
    namedExports: {
      ...realEngines,
      packageEngine: async () => {
        engine.calls += 1;
        if (engine.gate) await engine.gate;
        if (engine.fail) throw new Error("model down");
        return packages;
      },
      thumbnailEngine: async () => thumbnails,
    },
  });
  const realCut = await import("@/lib/videos/create-cut");
  mock.module("@/lib/videos/create-cut", {
    namedExports: {
      ...realCut,
      loadEngineContext: async () => ({
        brain: { packaging: {}, content: {}, structure: {}, creator: {}, ready: false },
        identity: { refs: [] },
        lessons: [],
        intelligence: { channelId: null, memoryOn: false, claims: [], unknowns: [] },
      }),
    },
  });
  ({ createRescuePack } = await import("./create-rescue-pack.ts"));
});

after(async () => {
  if (cleanup) await cleanup();
});

async function seedSource(label: string) {
  const youtubeVideoId = `rescue-${label}-${crypto.randomUUID()}`.slice(0, 40);
  await getDb().insert(schema.youtubeVideos).values({
    channelId: fixtures.channelA.id,
    youtubeVideoId,
    title: `Source ${label}`,
    catalogKind: "regular",
    visibility: "public",
  });
  engine.calls = 0;
  engine.gate = null;
  engine.fail = false;
  return youtubeVideoId;
}

async function rescueRows(youtubeVideoId: string) {
  return getDb()
    .select({ id: schema.videos.id })
    .from(schema.videos)
    .where(
      and(
        eq(schema.videos.channelId, fixtures.channelA.id),
        eq(schema.videos.kind, "rescue"),
        eq(schema.videos.youtubeVideoId, youtubeVideoId),
      ),
    );
}

test("double-click Rescue creates one Rescue Video and pays the model once", async (t) => {
  if (skipReason) return t.skip(skipReason);
  const youtubeVideoId = await seedSource("double");
  let release: () => void = () => undefined;
  engine.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const input = { channelId: fixtures.channelA.id, userId: fixtures.userA.id, youtubeVideoId };
  const first = createRescuePack(input);
  const second = createRescuePack(input);
  await new Promise((resolve) => setTimeout(resolve, 150));
  release();
  const results = await Promise.all([first, second]);

  assert.equal(engine.calls, 1, "the model is called once");
  const rows = await rescueRows(youtubeVideoId);
  assert.equal(rows.length, 1, "one Rescue Video");
  assert.equal(results[0]?.videoId, rows[0]?.id);
  assert.equal(results[1]?.videoId, rows[0]?.id);
  const saved = await getDb().select().from(schema.packages).where(eq(schema.packages.videoId, rows[0]!.id));
  assert.equal(saved.length, 3);
});

test("a Rescue whose generation fails is retryable, not stuck", async (t) => {
  if (skipReason) return t.skip(skipReason);
  const youtubeVideoId = await seedSource("retry");
  const input = { channelId: fixtures.channelA.id, userId: fixtures.userA.id, youtubeVideoId };
  engine.fail = true;
  await assert.rejects(createRescuePack(input));
  assert.equal((await rescueRows(youtubeVideoId)).length, 0);

  engine.fail = false;
  const retry = await createRescuePack(input);
  assert.equal(retry?.reused, false);
  assert.equal(engine.calls, 2);
  assert.equal((await rescueRows(youtubeVideoId)).length, 1);
});

test("a Rescue claim left empty by a crashed attempt is taken over after its lease", async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { RESCUE_CLAIM_LEASE_MS } = await import("./create-rescue-pack.ts");
  const youtubeVideoId = await seedSource("stale");
  const db = getDb();
  const [stale] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      kind: "rescue",
      topicInput: "Source stale",
      youtubeVideoId,
      updatedAt: new Date(Date.now() - RESCUE_CLAIM_LEASE_MS - 60_000),
    })
    .returning({ id: schema.videos.id });
  const input = { channelId: fixtures.channelA.id, userId: fixtures.userA.id, youtubeVideoId };

  const result = await createRescuePack(input);
  assert.equal(result?.videoId, stale!.id);
  assert.equal(result?.reused, false);
  assert.equal(engine.calls, 1);

  // A fresh, empty claim (another tab still generating) is returned as-is without a model call.
  const pendingId = await seedSource("pending");
  const [pending] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      kind: "rescue",
      topicInput: "Source pending",
      youtubeVideoId: pendingId,
    })
    .returning({ id: schema.videos.id });
  const waiting = await createRescuePack({ ...input, youtubeVideoId: pendingId });
  assert.deepEqual(waiting, { videoId: pending!.id, reused: true });
  assert.equal(engine.calls, 0);
});
