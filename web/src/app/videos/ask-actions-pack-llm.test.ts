import assert from "node:assert/strict";
import test, { after, before, mock } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { localPackRewrite } from "@/lib/videos/ask-local.ts";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let askOnVideo: typeof import("@/app/videos/ask-actions").askOnVideo;
let llmPackPayload: unknown = null;
let duringPackCall: (() => Promise<void>) | null = null;

const LOCKED_HOOK = "Keep this hook spoken line exactly as written for the lock test.";
const LLM_BODY = "LLM rewritten body spoken lines stay long enough to parse as a section.";
const LLM_THUMB_TEXT = "NAME THE COST";
const LLM_CLIP_TITLE = "LLM CLIP TITLE UNIQUE";

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

function asSpec(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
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
  mock.module("@/lib/llm", {
    namedExports: {
      llmConfigured: () => true,
      llmCallsAllowed: () => true,
      completeJson: async (input: { schemaName?: string }) => {
        if (input.schemaName === "askPack") {
          if (duringPackCall) await duringPackCall();
          return llmPackPayload;
        }
        return null;
      },
    },
  });
  ({ askOnVideo } = await import("@/app/videos/ask-actions"));
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

async function seedPackVideo() {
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
  const [pkg] = await db
    .insert(schema.packages)
    .values({
      videoId: video.id,
      slot: "a",
      title: "Night shift overtime",
      job: "browse",
      why: "Packaging for overtime",
      recommended: true,
      chosen: true,
      thumbSpecJson: {
        promise: "Original local promise about overtime that stays distinctive.",
        composition: "16:9 graphic. Spec only; no generated file.",
        textOnThumb: "OVERTIME",
        genInstructions: "Render 16:9 for overtime. Spec only until image generation is enabled.",
        renderer: "keep-me",
      },
    })
    .returning({ id: schema.packages.id });
  assert.ok(pkg);
  const [hook] = await db
    .insert(schema.sections)
    .values({
      videoId: video.id,
      idx: 0,
      startLabel: "00:00",
      estS: 22,
      title: "Hook",
      talkingPoints: "open hook points",
      fullScript: LOCKED_HOOK,
      visualCue: "A-roll",
      locked: true,
    })
    .returning({ id: schema.sections.id });
  const [body] = await db
    .insert(schema.sections)
    .values({
      videoId: video.id,
      idx: 1,
      startLabel: "00:22",
      estS: 40,
      title: "Walkthrough",
      talkingPoints: "body talking points for the walkthrough",
      fullScript: "Body spoken lines for the walkthrough stay long enough to rewrite.",
      visualCue: "A-roll",
      locked: false,
    })
    .returning({ id: schema.sections.id });
  const [moment] = await db
    .insert(schema.brollMoments)
    .values({
      videoId: video.id,
      sectionId: body.id,
      kind: "film",
      title: "Desk overtime clock",
      prompt: "Film the overtime clock on the wall, no creator face.",
      clipSpecJson: { renderer: "keep-clip", facePolicy: "default_off" },
      status: "idle",
    })
    .returning({ id: schema.brollMoments.id });
  return { video, pkg, hook, body, moment };
}

test("AT-12 pack Ask takes thumb/clip specs from the mocked LLM payload and keeps locked sections", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const seeded = await seedPackVideo();
  llmPackPayload = {
    title: "Night shift overtime, named",
    sections: [
      {
        idx: 0,
        talkingPoints: "llm hook points that are long enough",
        fullScript: "LLM tried to replace the locked hook with this spoken rewrite.",
      },
      { idx: 1, talkingPoints: "llm body talking points long enough", fullScript: LLM_BODY },
    ],
    thumbnails: [
      {
        slot: "a",
        promise: "LLM rewritten promise names the overtime mechanism on the thumbnail.",
        composition: "Close-up clock on the left, payoff text on the right, 16:9.",
        textOnThumb: LLM_THUMB_TEXT,
        identity: "graphic_only",
        genInstructions: "Diagram the overtime clock. Spec only; do not generate a file.",
      },
    ],
    clips: [
      {
        id: seeded.moment.id,
        title: LLM_CLIP_TITLE,
        prompt: "LLM clip prompt shows the overtime mechanism, not the vibe.",
      },
    ],
  };

  const result = await askOnVideo(
    null,
    form({
      videoId: seeded.video.id,
      tab: "script",
      prompt: "rewrite the whole script",
    }),
  );
  assert.equal(result?.error, undefined, result?.error);
  assert.match(result?.ok ?? "", /Updated/i);

  const db = getDb();
  const [pkg] = await db.select().from(schema.packages).where(eq(schema.packages.id, seeded.pkg.id));
  const thumb = asSpec(pkg.thumbSpecJson);
  assert.equal(thumb.textOnThumb, LLM_THUMB_TEXT);
  assert.equal(thumb.renderer, "keep-me");

  const [moment] = await db.select().from(schema.brollMoments).where(eq(schema.brollMoments.id, seeded.moment.id));
  assert.equal(moment.title, LLM_CLIP_TITLE);
  assert.equal(asSpec(moment.clipSpecJson).renderer, "keep-clip");

  const [hook] = await db.select().from(schema.sections).where(eq(schema.sections.id, seeded.hook.id));
  assert.equal(hook.fullScript, LOCKED_HOOK);
  const [body] = await db.select().from(schema.sections).where(eq(schema.sections.id, seeded.body.id));
  assert.equal(body.fullScript, LLM_BODY);

  const interventions = await db
    .select()
    .from(schema.interventions)
    .where(eq(schema.interventions.videoId, seeded.video.id));
  assert.ok(interventions.some((row) => row.block === "package" && row.actor === "ask"));
});

test("AT-12 pack Ask falls back to local thumb/clip specs when the LLM omits or invalidates them", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const seeded = await seedPackVideo();
  const expectedLocal = localPackRewrite({
    prompt: "rewrite the whole script",
    topic: "Night shift overtime",
    title: "Night shift overtime",
    sections: [
      { idx: 0, talkingPoints: "open hook points", fullScript: LOCKED_HOOK, locked: true },
      {
        idx: 1,
        talkingPoints: "body talking points for the walkthrough",
        fullScript: "Body spoken lines for the walkthrough stay long enough to rewrite.",
        locked: false,
      },
    ],
    packages: [
      {
        slot: "a",
        title: "Night shift overtime",
        thumbSpecJson: {
          promise: "Original local promise about overtime that stays distinctive.",
          composition: "16:9 graphic. Spec only; no generated file.",
          textOnThumb: "OVERTIME",
          genInstructions: "Render 16:9 for overtime. Spec only until image generation is enabled.",
          renderer: "keep-me",
        },
      },
    ],
    moments: [
      {
        id: seeded.moment.id,
        title: "Desk overtime clock",
        prompt: "Film the overtime clock on the wall, no creator face.",
        clipSpecJson: { renderer: "keep-clip", facePolicy: "default_off" },
      },
    ],
  });

  llmPackPayload = {
    title: "Night shift overtime, named",
    sections: [{ idx: 1, talkingPoints: "llm body talking points long enough", fullScript: LLM_BODY }],
    thumbnails: [{ slot: "a", promise: "short" }],
    clips: [{ id: seeded.moment.id, title: "x" }],
  };

  const result = await askOnVideo(
    null,
    form({
      videoId: seeded.video.id,
      tab: "script",
      prompt: "rewrite the whole script",
    }),
  );
  assert.equal(result?.error, undefined, result?.error);

  const db = getDb();
  const [pkg] = await db.select().from(schema.packages).where(eq(schema.packages.id, seeded.pkg.id));
  assert.deepEqual(asSpec(pkg.thumbSpecJson), expectedLocal.thumbnails[0]?.spec);
  assert.equal(asSpec(pkg.thumbSpecJson).textOnThumb, "OVERTIME");
  assert.notEqual(asSpec(pkg.thumbSpecJson).textOnThumb, LLM_THUMB_TEXT);

  const [moment] = await db.select().from(schema.brollMoments).where(eq(schema.brollMoments.id, seeded.moment.id));
  assert.equal(moment.title, expectedLocal.clips[0]?.title);
  assert.notEqual(moment.title, LLM_CLIP_TITLE);
  assert.deepEqual(asSpec(moment.clipSpecJson), expectedLocal.clips[0]?.spec);

  const [hook] = await db.select().from(schema.sections).where(eq(schema.sections.id, seeded.hook.id));
  assert.equal(hook.fullScript, LOCKED_HOOK);
});

test("pack Ask does not overwrite a section the creator locked while Teal was writing", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const seeded = await seedPackVideo();
  const db = getDb();
  const originalBody = "Body spoken lines for the walkthrough stay long enough to rewrite.";
  llmPackPayload = {
    title: "Night shift overtime, named",
    sections: [{ idx: 1, talkingPoints: "llm body talking points long enough", fullScript: LLM_BODY }],
  };
  duringPackCall = async () => {
    await db.update(schema.sections).set({ locked: true }).where(eq(schema.sections.id, seeded.body.id));
  };
  try {
    const result = await askOnVideo(
      null,
      form({ videoId: seeded.video.id, tab: "script", prompt: "rewrite the whole script" }),
    );
    assert.match(result?.error ?? "", /changed while Teal was writing/i);
    assert.equal(result?.ok, undefined);
  } finally {
    duringPackCall = null;
  }

  const [body] = await db.select().from(schema.sections).where(eq(schema.sections.id, seeded.body.id));
  assert.equal(body.locked, true);
  assert.equal(body.fullScript, originalBody);
  const [pkg] = await db.select().from(schema.packages).where(eq(schema.packages.id, seeded.pkg.id));
  assert.equal(pkg.title, "Night shift overtime");
  const interventions = await db
    .select()
    .from(schema.interventions)
    .where(eq(schema.interventions.videoId, seeded.video.id));
  assert.ok(!interventions.some((row) => row.actor === "ask"));
});
