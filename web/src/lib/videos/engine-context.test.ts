import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { persistTealChoiceEvents } from "@/lib/intelligence/teal-choice-record";
import { eventForPackageChoice, eventsForPackageCut } from "@/lib/intelligence/teal-choice-events";
import { MIN_LESSON_EVIDENCE } from "@/lib/intelligence/thresholds";
import { listIdentityFields, saveIdentityField } from "@/lib/identity/store";
import { loadEngineContext } from "@/lib/videos/engine-context";
import { addToMyChannels } from "@/lib/reference-library/my-channels";
import { canonicalChannelUrl } from "@/lib/reference-library/parse-youtube";
import { putPublicCache } from "@/lib/reference-library/store";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const extraVideoIds: string[] = [];

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  const db = getDb();
  await db.delete(schema.tealChoiceEvents).where(eq(schema.tealChoiceEvents.channelId, fixtures.channelA.id));
  for (const id of extraVideoIds) {
    await db.delete(schema.videos).where(eq(schema.videos.id, id));
  }
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("loadEngineContext Memory ON includes eligible choice-loop priors; Memory OFF strips them and keeps Identity", async () => {
  const db = getDb();
  await saveIdentityField({
    userId: fixtures.userA.id,
    card: "channel",
    key: "core_promise",
    value: "Teach one chess pattern cleanly",
  });

  const packages = [
    { slot: "a" as const, title: "Payoff title", job: "browse" as const, recommended: true, chosen: false },
    { slot: "b" as const, title: "Search title", job: "search" as const, recommended: false, chosen: true },
  ];
  for (let i = 0; i < MIN_LESSON_EVIDENCE; i++) {
    const [video] = await db
      .insert(schema.videos)
      .values({ userId: fixtures.userA.id, channelId: fixtures.channelA.id, topicInput: `Choice loop ${i}` })
      .returning({ id: schema.videos.id });
    extraVideoIds.push(video.id);
    const cut = packages.map((item) => ({ ...item, id: `${video.id}-${item.slot}` }));
    // Only the creator's own pick (not Produce's default) teaches a preference.
    await persistTealChoiceEvents(
      [
        ...eventsForPackageCut({ videoId: video.id, packages: cut }),
        eventForPackageChoice({ videoId: video.id, pkg: cut.find((item) => item.chosen)! }),
      ],
      { userId: fixtures.userA.id, channelId: fixtures.channelA.id },
      db,
    );
  }

  const on = await loadEngineContext(fixtures.channelA.id, fixtures.userA.id, { channelMemoryOn: true });
  const off = await loadEngineContext(fixtures.channelA.id, fixtures.userA.id, { channelMemoryOn: false });
  assert.ok(on.intelligence.claims.some((claim) => claim.id === "choice:title-slot"));
  assert.match(on.intelligence.claims.find((claim) => claim.id === "choice:title-slot")?.text ?? "", /search/);
  assert.ok(!off.intelligence.claims.some((claim) => claim.provenance.sourceType === "teal_choice"));
  assert.ok(
    off.identity.cards?.some(
      (card) => card.key === "core_promise" && card.value === "Teach one chess pattern cleanly",
    ),
  );
  const fields = await listIdentityFields(fixtures.userA.id);
  assert.equal(fields.find((row) => row.key === "core_promise")?.value, "Teach one chess pattern cleanly");
  assert.ok(!fields.some((row) => /ctr|hold/i.test(row.key)));
});

test("no connected Brain: Produce falls back to the first My channels entry's public profile", async () => {
  const db = getDb();
  const userId = crypto.randomUUID();
  await db.insert(schema.users).values({ id: userId, email: `ec-pp-${userId.slice(0, 8)}@teal.test` });
  const channelYoutubeId = `UC${crypto.randomUUID().replace(/-/g, "").slice(0, 22)}`;
  const videoIds = [0, 1, 2].map((i) => `ec${channelYoutubeId.slice(2, 10)}${i}`);
  try {
    await putPublicCache(db, { youtubeId: channelYoutubeId, kind: "channel", title: "Public Only" });
    for (const [i, id] of videoIds.entries()) {
      await putPublicCache(db, {
        youtubeId: id,
        kind: "video",
        title: `Public upload ${i}`,
        channelYoutubeId,
        publishedAt: new Date(Date.now() - (i + 1) * 86_400_000),
        durationS: 400,
        viewCount: 50,
      });
    }
    await addToMyChannels(db, userId, canonicalChannelUrl(channelYoutubeId));
    const on = await loadEngineContext(null, userId, { channelMemoryOn: true });
    const off = await loadEngineContext(null, userId, { channelMemoryOn: false });
    assert.equal(on.publicProfile?.title, "Public Only");
    assert.ok(on.intelligence.claims.some((claim) => claim.id.startsWith("public-profile:") && claim.scope === "reference"));
    assert.equal(off.publicProfile, null);
    assert.ok(!off.intelligence.claims.some((claim) => claim.id.startsWith("public-profile:")));
  } finally {
    await db.delete(schema.users).where(eq(schema.users.id, userId));
    await db.delete(schema.youtubePublicCache).where(inArray(schema.youtubePublicCache.youtubeId, [channelYoutubeId, ...videoIds]));
  }
});
