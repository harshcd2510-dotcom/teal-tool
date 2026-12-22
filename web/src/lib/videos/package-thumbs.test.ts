import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { creditBalance } from "@/lib/metering/credits";
import type { ImageRenderDeps } from "@/lib/renderers/image";
import type { ImageModelId } from "@/lib/renderers/image-models";
import { renderHomePackageThumbs } from "./package-thumbs.ts";
import { setAlwaysBestThumb, thumbPreference } from "./thumb-preference.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const ENV_KEYS = [
  "TEAL_IMAGE_GENERATION",
  "TEAL_IMAGE_RENDERER",
  "REPLICATE_API_TOKEN",
  "OPENAI_API_KEY",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
  "TEAL_LLM_BUDGET_OVERRIDE",
  "TEAL_DEFAULT_PLAN",
] as const;
const savedEnv: Record<string, string | undefined> = {};

function deps() {
  const calls: ImageModelId[] = [];
  const d: ImageRenderDeps = {
    generate: async (id) => {
      calls.push(id);
      return { bytes: Buffer.from(`png-${id}`), contentType: "image/png" };
    },
    optimize: async (input) => input,
    putObject: async () => undefined,
  };
  return { calls, deps: d };
}

async function resetPackages() {
  const db = getDb();
  const videoId = fixtures.videoA.id;
  await db.delete(schema.packages).where(eq(schema.packages.videoId, videoId));
  await db.insert(schema.packages).values([
    { videoId, slot: "a", title: "A", job: "browse", recommended: false, thumbSpecJson: { promise: "A", renderStatus: "deferred" } },
    { videoId, slot: "b", title: "B", job: "browse", recommended: true, thumbSpecJson: { promise: "B", renderStatus: "deferred" } },
    { videoId, slot: "c", title: "C", job: "browse", recommended: false, thumbSpecJson: { promise: "C", renderStatus: "deferred" } },
  ]);
}

async function packagesBySlot() {
  const rows = await getDb().select().from(schema.packages).where(eq(schema.packages.videoId, fixtures.videoA.id));
  return Object.fromEntries(rows.map((row) => [row.slot, row]));
}

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
});
beforeEach(async () => {
  Object.assign(process.env, {
    TEAL_IMAGE_GENERATION: "1",
    TEAL_IMAGE_RENDERER: "grok-imagine-2",
    REPLICATE_API_TOKEN: "r8_test",
    OPENAI_API_KEY: "sk-test",
    R2_ACCOUNT_ID: "acct",
    R2_ACCESS_KEY_ID: "key",
    R2_SECRET_ACCESS_KEY: "secret",
    R2_BUCKET: "bucket",
    TEAL_LLM_BUDGET_OVERRIDE: "1",
    TEAL_DEFAULT_PLAN: "pro",
  });
  const db = getDb();
  await db.update(schema.users).set({ plan: null, alwaysBestThumb: null }).where(eq(schema.users.id, fixtures.userA.id));
  await db.delete(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
  await db.delete(schema.creditHolds).where(eq(schema.creditHolds.userId, fixtures.userA.id));
  await db.delete(schema.creditPeriods).where(eq(schema.creditPeriods.userId, fixtures.userA.id));
  await resetPackages();
});
after(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await cleanup();
});

test("Pro Home package: best on the recommended slot, Grok and GPT Image Medium on the others", async () => {
  const { calls, deps: d } = deps();
  const out = await renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, d);
  assert.equal(out.rendered, 3);
  assert.deepEqual([...calls].sort(), ["flare-high", "gpt-medium", "grok"]);
  const rows = await packagesBySlot();
  assert.ok(rows.b!.thumbR2Key?.startsWith(`thumbs/${fixtures.videoA.id}/${rows.b!.id}/`));
  assert.equal((rows.b!.thumbSpecJson as Record<string, unknown>).imageTier, "best");
  assert.equal((rows.a!.thumbSpecJson as Record<string, unknown>).imageModel, "grok");
  assert.equal((rows.c!.thumbSpecJson as Record<string, unknown>).renderStatus, "ready");
  assert.equal((await creditBalance(fixtures.userA.id)).used, 4);
});

test("Starter Home package: three standard thumbnails, no credits spent", async () => {
  process.env.TEAL_DEFAULT_PLAN = "starter";
  const { calls, deps: d } = deps();
  await renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, d);
  assert.deepEqual([...calls].sort(), ["gpt-medium", "grok", "grok"]);
  assert.equal((await creditBalance(fixtures.userA.id)).used, 0);
});

test("a second run never re-renders or re-pays a slot", async () => {
  const first = deps();
  await renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, first.deps);
  const second = deps();
  const [a, b] = await Promise.all([
    renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, second.deps),
    renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, second.deps),
  ]);
  assert.equal(a.rendered + b.rendered, 0);
  assert.equal(second.calls.length, 0);
  assert.equal((await creditBalance(fixtures.userA.id)).used, 4);
});

test("concurrent first runs render each slot once", async () => {
  const shared = deps();
  await Promise.all([
    renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, shared.deps),
    renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, shared.deps),
  ]);
  assert.equal(shared.calls.length, 3);
});

test("an upload made while the automatic render runs wins; the render's file is deleted", async () => {
  const uploaded = `thumbs/${fixtures.videoA.id}/upload`;
  const deleted: string[] = [];
  const { deps: d } = deps();
  d.generate = async (id) => {
    // The creator uploads to every slot while the provider is still working.
    await getDb().update(schema.packages).set({ thumbR2Key: uploaded }).where(eq(schema.packages.videoId, fixtures.videoA.id));
    return { bytes: Buffer.from(`png-${id}`), contentType: "image/png" };
  };
  d.deleteObject = async (key) => deleted.push(key);
  const out = await renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, d);
  assert.equal(out.rendered, 0);
  const rows = await packagesBySlot();
  for (const slot of ["a", "b", "c"]) assert.equal(rows[slot]!.thumbR2Key, uploaded);
  assert.equal(deleted.length, 3);
  assert.ok(deleted.every((key) => key !== uploaded));
});

test("a slot stuck in rendering past its lease is claimed again", async () => {
  const db = getDb();
  await db
    .update(schema.packages)
    .set({ thumbSpecJson: { promise: "B", renderStatus: "rendering", renderClaimedAt: "2026-01-01T00:00:00Z" } })
    .where(and(eq(schema.packages.videoId, fixtures.videoA.id), eq(schema.packages.slot, "b")));
  await db
    .update(schema.packages)
    .set({ thumbSpecJson: { promise: "C", renderStatus: "rendering", renderClaimedAt: new Date().toISOString() } })
    .where(and(eq(schema.packages.videoId, fixtures.videoA.id), eq(schema.packages.slot, "c")));
  const { calls, deps: d } = deps();
  await renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, d);
  assert.equal(calls.length, 2, "slot a (deferred) and slot b (expired claim); slot c's claim is still live");
  const rows = await packagesBySlot();
  assert.ok(rows.b!.thumbR2Key);
  assert.equal(rows.c!.thumbR2Key, null);
  assert.equal((rows.b!.thumbSpecJson as Record<string, unknown>).renderClaimedAt, undefined);
});

test("image generation off: Produce renders nothing", async () => {
  delete process.env.TEAL_IMAGE_GENERATION;
  const { calls, deps: d } = deps();
  const out = await renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, d);
  assert.equal(out.rendered, 0);
  assert.equal(calls.length, 0);
});

test("the best-thumbnail answer is stored once and changes the defaults", async () => {
  assert.deepEqual(await thumbPreference(fixtures.userA.id), { plan: "pro", alwaysBest: null, ask: true });
  await setAlwaysBestThumb(fixtures.userA.id, false);
  assert.deepEqual(await thumbPreference(fixtures.userA.id), { plan: "pro", alwaysBest: false, ask: false });
  const { calls, deps: d } = deps();
  await renderHomePackageThumbs(fixtures.videoA.id, fixtures.userA.id, d);
  assert.deepEqual([...calls].sort(), ["gpt-medium", "grok", "grok"]);
});
