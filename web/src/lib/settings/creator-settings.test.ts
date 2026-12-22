import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  getProductionSettings,
  getTipsSeen,
  markTipSeen,
  resetTipsSeen,
  updateProductionSettings,
} from "@/lib/settings/creator-settings";
import { PRODUCTION_DEFAULTS } from "@/lib/settings/production";
import { IDENTITY_KINDS } from "@/lib/identity/kinds";
import { faceSetId } from "@/lib/identity/face";
import { loadEngineContext } from "@/lib/videos/engine-context";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  // Three photos and a Face card approval for exactly them: the face is in use unless turned off.
  const consentAt = new Date("2026-10-08T10:00:00Z");
  const refs = IDENTITY_KINDS.map((kind) => ({ userId: fixtures.userB.id, kind, r2Key: `identity/${fixtures.userB.id}/${kind}`, consentAt }));
  await getDb().insert(schema.identityRefs).values(refs);
  await getDb()
    .insert(schema.identitySettings)
    .values({ userId: fixtures.userB.id, faceApprovedSet: faceSetId(refs), faceApprovedAt: consentAt });
});

after(async () => {
  await getDb().delete(schema.creatorSettings).where(eq(schema.creatorSettings.userId, fixtures.userB.id));
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("defaults without a row", async () => {
  assert.deepEqual(await getProductionSettings(fixtures.userB.id), PRODUCTION_DEFAULTS);
});

test("update then read", async () => {
  await updateProductionSettings(fixtures.userB.id, { useFaceOnThumbs: false, filmCopyMode: "both" });
  assert.deepEqual(await getProductionSettings(fixtures.userB.id), {
    ...PRODUCTION_DEFAULTS,
    useFaceOnThumbs: false,
    filmCopyMode: "both",
  });
});

test("face off without a channel reaches engine context", async () => {
  await updateProductionSettings(fixtures.userB.id, { useFaceOnThumbs: true });
  assert.equal((await loadEngineContext(null, fixtures.userB.id)).identity.refs.length, 3, "face on: photos used");
  await updateProductionSettings(fixtures.userB.id, { useFaceOnThumbs: false });
  assert.equal((await loadEngineContext(null, fixtures.userB.id)).identity.refs.length, 0, "face off: no photo");
});

test("closed tips stay closed, once each, and Show tips again clears them", async () => {
  await getDb().delete(schema.creatorSettings).where(eq(schema.creatorSettings.userId, fixtures.userB.id));
  assert.deepEqual(await getTipsSeen(fixtures.userB.id), []);
  await Promise.all([markTipSeen(fixtures.userB.id, "home-how"), markTipSeen(fixtures.userB.id, "video-intro")]);
  await markTipSeen(fixtures.userB.id, "home-how");
  assert.deepEqual((await getTipsSeen(fixtures.userB.id)).sort(), ["home-how", "video-intro"]);
  // Production settings and the tips share a row; neither write clobbers the other.
  await updateProductionSettings(fixtures.userB.id, { extraSeoTags: true });
  assert.equal((await getTipsSeen(fixtures.userB.id)).length, 2);
  assert.equal((await getProductionSettings(fixtures.userB.id)).extraSeoTags, true);
  await resetTipsSeen(fixtures.userB.id);
  assert.deepEqual(await getTipsSeen(fixtures.userB.id), []);
  assert.deepEqual(await getTipsSeen(fixtures.userA.id), [], "another creator's tips are untouched");
});
