import assert from "node:assert/strict";
import test, { after, before, mock } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { queuedProduceProgress } from "@/lib/videos/produce-progress";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let askOnVideo: typeof import("@/app/videos/ask-actions").askOnVideo;
let undoLastAsk: typeof import("@/app/videos/ask-actions").undoLastAsk;

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  mock.module("next/cache", { namedExports: { revalidatePath: () => {} } });
  mock.module("@/auth", {
    namedExports: {
      auth: async () => {
        const { getMockSessionUser } = await import("@/test/mock-auth-state.ts");
        const user = getMockSessionUser();
        return user ? { user } : null;
      },
    },
  });
  ({ askOnVideo, undoLastAsk } = await import("@/app/videos/ask-actions"));
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("AT-18 Rescue Ask on a freshly created Rescue pack rewrites packaging", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const db = getDb();
  const clickbaitTitle = "You won't believe this secret to Night shift overtime";
  const [video] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      kind: "rescue",
      status: "cut_ready",
      topicInput: "Night shift overtime",
      youtubeVideoId: `yt-rescue-at18-${crypto.randomUUID()}`,
    })
    .returning({ id: schema.videos.id });
  assert.ok(video);
  const [pkg] = await db
    .insert(schema.packages)
    .values({
      videoId: video.id,
      slot: "a",
      title: clickbaitTitle,
      job: "browse",
      why: "Packaging rescue",
      recommended: true,
      chosen: false,
      thumbSpecJson: { promise: "You won't believe this", textOnThumb: "SECRET" },
    })
    .returning({ id: schema.packages.id });
  assert.ok(pkg);

  const [fresh] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id));
  assert.equal(fresh.produceProgressJson, null);
  assert.equal(fresh.researchJson, null);
  assert.equal(fresh.kitJson, null);

  const result = await askOnVideo(
    null,
    form({
      videoId: video.id,
      tab: "rescue",
      prompt: "less clickbait title",
    }),
  );
  assert.equal(result?.error, undefined, result?.error);
  assert.match(result?.ok ?? "", /quieter|Updated/i);

  const [updated] = await db.select().from(schema.packages).where(eq(schema.packages.id, pkg.id));
  assert.notEqual(updated.title, clickbaitTitle);
  assert.match(updated.title, /Night shift overtime/i);

  const sections = await db.select().from(schema.sections).where(eq(schema.sections.videoId, video.id));
  assert.equal(sections.length, 0);
});

test("unfinished Produce Script Ask is still refused as still building", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const db = getDb();
  const [video] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      kind: "next",
      status: "producing",
      topicInput: "Night shift overtime",
      produceProgressJson: queuedProduceProgress("at-18-unfinished"),
    })
    .returning({ id: schema.videos.id });
  assert.ok(video);
  await db.insert(schema.packages).values({
    videoId: video.id,
    slot: "a",
    title: "Night shift overtime",
    job: "browse",
    recommended: true,
    chosen: false,
  });
  const originalHook = "Keep this spoken hook exactly as written.";
  await db.insert(schema.sections).values({
    videoId: video.id,
    idx: 0,
    startLabel: "00:00",
    estS: 20,
    title: "Hook",
    talkingPoints: "open",
    fullScript: originalHook,
    visualCue: "A-roll",
  });

  const result = await askOnVideo(
    null,
    form({
      videoId: video.id,
      tab: "script",
      prompt: "rewrite the hook",
    }),
  );
  assert.match(result?.error ?? "", /still building/i);
  assert.equal(result?.ok, undefined);

  const [section] = await db.select().from(schema.sections).where(eq(schema.sections.videoId, video.id));
  assert.equal(section.fullScript, originalHook);
});

test("tab=rescue posted on an unfinished Produce video does not bypass stage gating", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const db = getDb();
  const [video] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      kind: "next",
      status: "producing",
      topicInput: "Night shift overtime",
      produceProgressJson: queuedProduceProgress("rescue-tab-forged"),
    })
    .returning({ id: schema.videos.id });
  assert.ok(video);
  const originalTitle = "You won't believe this secret to Night shift overtime";
  const [pkg] = await db
    .insert(schema.packages)
    .values({
      videoId: video.id,
      slot: "a",
      title: originalTitle,
      job: "browse",
      recommended: true,
      chosen: false,
    })
    .returning({ id: schema.packages.id });
  assert.ok(pkg);

  const result = await askOnVideo(
    null,
    form({
      videoId: video.id,
      tab: "rescue",
      prompt: "less clickbait title",
    }),
  );
  assert.match(result?.error ?? "", /still building/i);
  assert.equal(result?.ok, undefined);

  const [unchanged] = await db.select().from(schema.packages).where(eq(schema.packages.id, pkg.id));
  assert.equal(unchanged.title, originalTitle);
});

test("undo of a title Ask keeps a Kit that finished building after the Ask", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const db = getDb();
  const progress = queuedProduceProgress("undo-title-kit-later");
  progress.stages.research.status = "ready";
  progress.stages.thumbnail.status = "ready";
  progress.stages.script.status = "building";
  const [video] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      kind: "next",
      status: "producing",
      topicInput: "Night shift overtime",
      produceProgressJson: progress,
    })
    .returning({ id: schema.videos.id });
  assert.ok(video);
  const originalTitle = "You won't believe this secret to Night shift overtime";
  const [pkg] = await db
    .insert(schema.packages)
    .values({ videoId: video.id, slot: "a", title: originalTitle, job: "browse", recommended: true, chosen: true })
    .returning({ id: schema.packages.id });
  assert.ok(pkg);

  const asked = await askOnVideo(null, form({ videoId: video.id, tab: "thumbnail", prompt: "less clickbait title" }));
  assert.equal(asked?.error, undefined, asked?.error);
  const [renamed] = await db.select().from(schema.packages).where(eq(schema.packages.id, pkg.id));
  assert.notEqual(renamed.title, originalTitle);

  // Produce finishes Kit after the Ask (built from the Ask's title).
  await db
    .update(schema.videos)
    .set({
      kitJson: {
        title: renamed.title,
        description: `${renamed.title}\n\nWhat the night shift really pays.`,
        chapters: "00:00 Hook",
        tags: ["overtime", "night shift"],
        checklist: ["Pin the payslip comment"],
        sources: null,
      },
    })
    .where(eq(schema.videos.id, video.id));

  const undone = await undoLastAsk(null, form({ videoId: video.id }));
  assert.equal(undone?.error, undefined, undone?.error);

  const [restoredPkg] = await db.select().from(schema.packages).where(eq(schema.packages.id, pkg.id));
  assert.equal(restoredPkg.title, originalTitle);
  const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id));
  const kit = row.kitJson as { title: string; description: string; tags: string[]; checklist: string[] };
  assert.deepEqual(kit.tags, ["overtime", "night shift"]);
  assert.deepEqual(kit.checklist, ["Pin the payslip comment"]);
  assert.equal(kit.title, originalTitle);
  assert.match(kit.description, /What the night shift really pays/);
});

test("undo of a section Ask does not revert a manual edit made to another section afterwards", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const db = getDb();
  const [video] = await db
    .insert(schema.videos)
    .values({
      userId: fixtures.userA.id,
      channelId: fixtures.channelA.id,
      kind: "next",
      status: "cut_ready",
      topicInput: "Night shift overtime",
      researchJson: { topic: "Night shift overtime" },
      kitJson: { title: "Night shift overtime" },
    })
    .returning({ id: schema.videos.id });
  assert.ok(video);
  await db.insert(schema.packages).values({
    videoId: video.id,
    slot: "a",
    title: "Night shift overtime",
    job: "browse",
    recommended: true,
    chosen: true,
  });
  const sectionText = (label: string) =>
    `${label} opens the math. Then it names the rate. Then it shows the payslip. Then it lands the point.`;
  const inserted = await db
    .insert(schema.sections)
    .values(
      [0, 1, 2].map((idx) => ({
        videoId: video.id,
        idx,
        startLabel: "00:00",
        estS: 30,
        title: `Section ${idx}`,
        talkingPoints: `points for section ${idx}`,
        fullScript: sectionText(`Section ${idx}`),
        visualCue: "A-roll",
      })),
    )
    .returning({ id: schema.sections.id, idx: schema.sections.idx });
  const byIdx = new Map(inserted.map((row) => [row.idx, row.id]));

  const asked = await askOnVideo(null, form({ videoId: video.id, tab: "script", prompt: "tighten section 2" }));
  assert.equal(asked?.error, undefined, asked?.error);
  const [rewritten] = await db.select().from(schema.sections).where(eq(schema.sections.id, byIdx.get(2)!));
  assert.notEqual(rewritten.fullScript, sectionText("Section 2"));

  const manual = "Manual edit to section one that the creator typed after Teal's rewrite.";
  await db.update(schema.sections).set({ fullScript: manual }).where(eq(schema.sections.id, byIdx.get(1)!));
  const [afterAsk] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id));
  await db
    .update(schema.videos)
    .set({ kitJson: { ...(afterAsk.kitJson as object), tags: ["creator tag"], checklist: ["creator step"] } })
    .where(eq(schema.videos.id, video.id));

  const undone = await undoLastAsk(null, form({ videoId: video.id }));
  assert.equal(undone?.error, undefined, undone?.error);

  const [one] = await db.select().from(schema.sections).where(eq(schema.sections.id, byIdx.get(1)!));
  assert.equal(one.fullScript, manual);
  const [two] = await db.select().from(schema.sections).where(eq(schema.sections.id, byIdx.get(2)!));
  assert.equal(two.fullScript, sectionText("Section 2"));
  const [row] = await db.select().from(schema.videos).where(eq(schema.videos.id, video.id));
  const kit = row.kitJson as { tags: string[]; checklist: string[] };
  assert.deepEqual(kit.tags, ["creator tag"]);
  assert.deepEqual(kit.checklist, ["creator step"]);
});
