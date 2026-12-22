import assert from "node:assert/strict";
import test, { before, after, mock } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
let fixtures: TestFixtures, cleanup: () => Promise<void>;
let userId: string | null = null;
let sectionId: string;
let save: typeof import("@/app/videos/script-actions").saveScriptSection;
function form(
  text = "A revised spoken sentence.",
  original = "Original spoken sentence.",
) {
  const data = new FormData();
  for (const [k, v] of Object.entries({
    videoId: fixtures.videoA.id,
    sectionId,
    field: "fullScript",
    text,
    original,
  }))
    data.set(k, v);
  return data;
}
before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  mock.module("next/cache", { namedExports: { revalidatePath: () => {} } });
  mock.module("@/auth", {
    namedExports: {
      auth: async () => (userId ? { user: { id: userId } } : null),
    },
  });
  const [row] = await getDb()
    .insert(schema.sections)
    .values({
      videoId: fixtures.videoA.id,
      idx: 0,
      startLabel: "00:00",
      estS: 25,
      title: "Hook",
      talkingPoints: "A point.",
      fullScript: "Original spoken sentence.",
      visualCue: "Keep this visual.",
    })
    .returning();
  sectionId = row.id;
  save = (await import("@/app/videos/script-actions")).saveScriptSection;
});
after(async () => await cleanup());
test("Script save requires an authenticated owner", async () => {
  assert.match((await save(null, form())).error ?? "", /Sign in/);
  userId = fixtures.userB.id;
  assert.match((await save(null, form())).error ?? "", /not found/);
});
test("Script save rejects locked and stale text without overwriting work", async () => {
  userId = fixtures.userA.id;
  await getDb()
    .update(schema.sections)
    .set({ locked: true })
    .where(eq(schema.sections.id, sectionId));
  assert.match((await save(null, form())).error ?? "", /Unlock/);
  await getDb()
    .update(schema.sections)
    .set({ locked: false })
    .where(eq(schema.sections.id, sectionId));
  assert.match(
    (await save(null, form("New words", "Old tab contents"))).error ?? "",
    /changed/,
  );
});
test("Script save records a manual edit and preserves other artifacts without explicit sync", async () => {
  userId = fixtures.userA.id;
  const result = await save(null, form());
  assert.equal(result.ok, true);
  const [section] = await getDb()
    .select()
    .from(schema.sections)
    .where(eq(schema.sections.id, sectionId));
  assert.equal(section.fullScript, "A revised spoken sentence.");
  assert.equal(section.visualCue, "Keep this visual.");
  const [video] = await getDb()
    .select()
    .from(schema.videos)
    .where(eq(schema.videos.id, fixtures.videoA.id));
  assert.deepEqual(video.kitJson, { title: "Test package A" });
  const events = await getDb()
    .select()
    .from(schema.interventions)
    .where(eq(schema.interventions.videoId, fixtures.videoA.id));
  assert.ok(events.some((x) => x.actor === "user" && x.block === "hook"));
});
test("Script save refuses empty content and invalid field names", async () => {
  assert.match((await save(null, form("  "))).error ?? "", /spoken/);
  const data = form();
  data.set("field", "visualCue");
  assert.match((await save(null, data)).error ?? "", /field/);
});
test("explicit timing sync updates Edit and Kit while retaining their content", async () => {
  userId = fixtures.userA.id;
  const db = getDb();
  await db
    .update(schema.videos)
    .set({
      editPlanJson: {
        rows: [
          {
            timeLabel: "old",
            beat: "Keep this beat",
            onScreen: "Keep this visual",
            capture: "Camera",
            speakRef: "Hook",
            motionCue: "Still",
          },
        ],
      },
      kitJson: {
        title: "Keep this title",
        sources: "Keep this source",
        chapters: "old",
      },
    })
    .where(eq(schema.videos.id, fixtures.videoA.id));
  const data = form("A second revision.", "A revised spoken sentence.");
  data.set("syncTiming", "on");
  assert.equal((await save(null, data)).ok, true);
  const [video] = await db
    .select()
    .from(schema.videos)
    .where(eq(schema.videos.id, fixtures.videoA.id));
  const edit = video.editPlanJson as {
    rows: Array<{ timeLabel: string; beat: string; onScreen: string }>;
  };
  const kit = video.kitJson as {
    title: string;
    sources: string;
    chapters: string;
  };
  assert.equal(edit.rows[0].timeLabel, "00:00");
  assert.equal(edit.rows[0].beat, "Keep this beat");
  assert.equal(edit.rows[0].onScreen, "Keep this visual");
  assert.equal(kit.title, "Keep this title");
  assert.equal(kit.sources, "Keep this source");
  assert.match(kit.chapters, /00:00 Hook/);
});
