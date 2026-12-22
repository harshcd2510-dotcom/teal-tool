import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
type RunResult = { ok?: boolean; error?: string; best?: { price: number; state: string } | null; packages?: unknown[] };
let runTool: (prev: null, formData: FormData) => Promise<RunResult | null>;
/** The mocked package engine reports a Best answer, as a Best model answering inside a Best run would. */
let packageAnswersBest = false;
let researchAnswersBest = false;
let packageRuns = 0;
/** Which engine tasks ran inside a Best scope on the last run (Metadata narrows them). */
let bestSeen: Record<string, boolean> = {};

async function seeBest(task: "package" | "script" | "kit") {
  bestSeen[task] = (await import("@/lib/llm/best")).activeBest(task) != null;
}
let lastResearchInput: Record<string, unknown> | null = null;
let lastScriptCtx: Record<string, unknown> | null = null;
let lastCutInput: Record<string, unknown> | null = null;
let produceFromResearch: (formData: FormData) => Promise<void>;

function assertRunResult(result: { ok?: boolean; error?: string } | null): asserts result is { ok?: boolean; error?: string } {
  assert.ok(result);
}

function installNextMocks() {
  // revalidatePath needs a Next request; outside one it throws and the run is not reported as saved.
  mock.module("next/cache", { namedExports: { revalidatePath: () => {} } });
  mock.module("next/navigation", {
    namedExports: {
      redirect: (url: string) => {
        throw Object.assign(new Error(`redirect:${url}`), { digest: `NEXT_REDIRECT;${url}` });
      },
    },
  });
}

function form(entries: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  installNextMocks();

  mock.module("@/auth", {
    namedExports: {
      auth: async () => {
        const { getMockSessionUser } = await import("@/test/mock-auth-state.ts");
        const user = getMockSessionUser();
        return user ? { user } : null;
      },
    },
  });

  mock.module("@/lib/engines", {
    namedExports: {
      packageEngine: async () => {
        packageRuns += 1;
        await seeBest("package");
        if (packageAnswersBest) (await import("@/lib/llm/best")).noteBestAnswer();
        return [];
      },
      scriptEngine: async (ctx: Record<string, unknown>) => {
        lastScriptCtx = ctx;
        await seeBest("script");
        return [];
      },
      researchDigest: (pack: { brief: { promise: string } }) => `digest:${pack.brief.promise}`,
      clipEngine: async () => [],
      thumbnailEngine: async () => [],
      kitEngine: async () => {
        await seeBest("kit");
        return { title: "", description: "", chapters: "", tags: [], checklist: [], sources: null };
      },
      identityEngine: () => ({ ready: false }),
      researchChannelNote: () => "channel note",
      topicResearchEngine: async (input: Record<string, unknown>) => {
        lastResearchInput = input;
        if (researchAnswersBest) (await import("@/lib/llm/best")).noteBestAnswer();
        return {
          topic: input.topic,
          overview: "Kodak invented the digital camera and still lost to it.",
          sections: [],
          terms: [],
          timeline: [],
          facts: [],
          stories: [],
          people: [],
          quotes: [],
          latest: [],
          hooks: [],
          myths: [],
          debates: [],
          questions: [],
          visuals: [],
          checkFirst: [],
          videos: [],
          angles: [{ title: "The camera Kodak buried", pitch: "Told through the 1975 prototype.", promise: "Why Kodak hid its own invention" }],
          brief: { promise: "How Kodak lost to the camera it invented", angle: "The innovator's dilemma", audience: "", points: ["Film paid the bills"] },
          verdict: null,
          sources: [],
          coverage: { web: false, searches: 0, model: true, asOf: "2026-10-08T00:00:00.000Z" },
        };
      },
    },
  });

  mock.module("@/lib/videos/create-cut", {
    namedExports: {
      loadEngineContext: async () => ({
        brain: null,
        identity: { refs: [] },
        lessons: [],
        intelligence: { channelId: null, memoryOn: true, claims: [], unknowns: [] },
        publicProfile: null,
      }),
      resolveAutoTier: () => "instant" as const,
      createCompleteCut: async (input: Record<string, unknown>) => {
        lastCutInput = input;
        return { videoId: fixtures.videoA.id, reused: false };
      },
    },
  });

  const actions = await import("@/app/tools/actions");
  runTool = actions.runTool as typeof runTool;
  produceFromResearch = actions.produceFromResearch as typeof produceFromResearch;
});

beforeEach(() => {
  setMockSessionUser(null);
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("runTool returns a sign-in error without session", async () => {
  const result = await runTool(null, form({ slug: "ideas", topic: "Valid topic here" }));
  assertRunResult(result);
  assert.equal(result.ok, false);
  assert.equal(result.error, "Sign in to run tools.");
});

test("runTool returns error for unknown tool slug", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await runTool(null, form({ slug: "titles", topic: "Valid topic here" }));
  assertRunResult(result);
  assert.equal(result.ok, false);
  assert.equal(result.error, "Unknown tool.");
});

test("runTool returns error when topic is too short", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await runTool(null, form({ slug: "ideas", topic: "ab" }));
  assertRunResult(result);
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /at least 3 characters/i);
});

test("runTool still runs with empty brain when user has no channel", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const result = await runTool(null, form({ slug: "ideas", topic: "Valid topic here" }));
  assertRunResult(result);
  assert.equal(result.ok, true);
  assert.equal(result.error, undefined);
});

test("runTool asks the creator to choose a plan instead of throwing", async () => {
  const saved = process.env.TEAL_DEFAULT_PLAN;
  process.env.TEAL_DEFAULT_PLAN = "none";
  try {
    setMockSessionUser({ id: fixtures.userB.id });
    const result = await runTool(null, form({ slug: "ideas", topic: "Valid topic here" }));
    assert.deepEqual(result, { ok: false, error: "AI features are turned off on this install (TEAL_DEFAULT_PLAN=none)." });
  } finally {
    if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
    else process.env.TEAL_DEFAULT_PLAN = saved;
  }
});

async function resetCredits(userId: string) {
  const { getDb, schema } = await import("@/lib/db");
  const { eq } = await import("drizzle-orm");
  await getDb().delete(schema.creditHolds).where(eq(schema.creditHolds.userId, userId));
  await getDb().delete(schema.creditPeriods).where(eq(schema.creditPeriods.userId, userId));
}

async function withBestKey<T>(fn: () => Promise<T>): Promise<T> {
  const saved = { key: process.env.ANTHROPIC_API_KEY, plan: process.env.TEAL_DEFAULT_PLAN };
  process.env.ANTHROPIC_API_KEY = "a";
  process.env.TEAL_DEFAULT_PLAN = "starter"; // 50 credits
  await resetCredits(fixtures.userB.id);
  try {
    return await fn();
  } finally {
    packageAnswersBest = false;
    researchAnswersBest = false;
    bestSeen = {};
    await resetCredits(fixtures.userB.id);
    for (const [key, value] of [["ANTHROPIC_API_KEY", saved.key], ["TEAL_DEFAULT_PLAN", saved.plan]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("Best on a tool: refused up front when no Best model is set, nothing runs", async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    setMockSessionUser({ id: fixtures.userB.id });
    const before = packageRuns;
    const result = await runTool(null, form({ slug: "ideas", topic: "Valid topic here", best: "1" }));
    assert.equal(result?.ok, false);
    assert.equal(result?.error, "Best isn't available right now.");
    assert.equal(packageRuns, before);
  } finally {
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});

test("Best · 2 on Ideas: charged when a Best model answered, and the toggle comes back with the new balance", async () => {
  await withBestKey(async () => {
    setMockSessionUser({ id: fixtures.userB.id });
    packageAnswersBest = true;
    const result = await runTool(null, form({ slug: "ideas", topic: "Valid topic here", best: "1" }));
    assert.equal(result?.ok, true);
    assert.deepEqual(result?.best, { price: 2, state: "ready" });
    const { creditBalance } = await import("@/lib/metering/credits");
    const balance = await creditBalance(fixtures.userB.id);
    assert.deepEqual([balance.used, balance.held], [2, 0]);
  });
});

test("Best · 3 on Metadata: titles and description on Best, the script draft for chapters stays on Auto", async () => {
  await withBestKey(async () => {
    setMockSessionUser({ id: fixtures.userB.id });
    packageAnswersBest = true;
    const result = await runTool(null, form({ slug: "metadata", topic: "Valid topic here", best: "1" }));
    assert.equal(result?.ok, true);
    assert.deepEqual(bestSeen, { package: true, script: false, kit: true });
    assert.deepEqual(result?.best, { price: 3, state: "ready" });
    const { creditBalance } = await import("@/lib/metering/credits");
    const balance = await creditBalance(fixtures.userB.id);
    assert.deepEqual([balance.used, balance.held], [3, 0]);
  });
});

test("Best · 5 on Script: the script runs on Best", async () => {
  await withBestKey(async () => {
    setMockSessionUser({ id: fixtures.userB.id });
    const result = await runTool(null, form({ slug: "script", topic: "Valid topic here", best: "1" }));
    assert.equal(result?.ok, true);
    assert.equal(bestSeen.script, true);
    assert.deepEqual(result?.best, { price: 5, state: "ready" });
  });
});

test("Best · 5 on a tool: refunded when no Best model answered", async () => {
  await withBestKey(async () => {
    setMockSessionUser({ id: fixtures.userB.id });
    const result = await runTool(null, form({ slug: "script", topic: "Valid topic here", best: "1" }));
    assert.equal(result?.ok, true);
    const { creditBalance } = await import("@/lib/metering/credits");
    const balance = await creditBalance(fixtures.userB.id);
    assert.deepEqual([balance.used, balance.held], [0, 0]);
  });
});

test("Best is ignored on B-roll (no Best task there)", async () => {
  await withBestKey(async () => {
    setMockSessionUser({ id: fixtures.userB.id });
    const result = await runTool(null, form({ slug: "broll", topic: "Valid topic here", best: "1" }));
    assert.equal(result?.ok, true);
    assert.equal(result?.best, undefined);
  });
});

test("Best · 10 on Research: charged when a Best model wrote the report", async () => {
  await withBestKey(async () => {
    setMockSessionUser({ id: fixtures.userB.id });
    researchAnswersBest = true;
    const result = (await runTool(null, form({ slug: "research", topic: "Valid topic here", best: "1" }))) as RunResult & {
      research?: unknown;
    };
    assert.equal(result?.ok, true);
    assert.ok(result?.research);
    assert.deepEqual(result?.best, { price: 10, state: "ready" });
    const { creditBalance } = await import("@/lib/metering/credits");
    const balance = await creditBalance(fixtures.userB.id);
    assert.deepEqual([balance.used, balance.held], [10, 0]);
  });
});

test("Best on Research: refunded when no Best model answered", async () => {
  await withBestKey(async () => {
    setMockSessionUser({ id: fixtures.userB.id });
    const result = await runTool(null, form({ slug: "research", topic: "Valid topic here", best: "1" }));
    assert.equal(result?.ok, true);
    const { creditBalance } = await import("@/lib/metering/credits");
    const balance = await creditBalance(fixtures.userB.id);
    assert.deepEqual([balance.used, balance.held], [0, 0]);
  });
});

test("runTool Research returns the report, passes notes and link, and saves the run", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  lastResearchInput = null;
  const result = (await runTool(
    null,
    form({
      slug: "research",
      topic: "Why did Kodak go bankrupt?",
      notes: "Did they really invent the digital camera?",
      sourceUrl: "https://example.com/kodak",
    }),
  )) as { ok?: boolean; research?: { overview: string }; sessionId?: string; runId?: string } | null;
  assert.ok(result);
  assert.equal(result.ok, true);
  assert.equal(result.research?.overview, "Kodak invented the digital camera and still lost to it.");
  // Assigned inside the mocked engine, so TypeScript cannot see it change.
  const input = lastResearchInput as Record<string, unknown> | null;
  assert.equal(input?.topic, "Why did Kodak go bankrupt?");
  assert.equal(input?.notes, "Did they really invent the digital camera?");
  assert.equal(input?.sourceUrl, "https://example.com/kodak");
  assert.equal(input?.channelNote, "channel note");
  assert.ok(result.sessionId, "the run is saved as a tool session");
  assert.ok(result.runId);
});

async function saveResearchRun(userId: string): Promise<string> {
  setMockSessionUser({ id: userId });
  const result = (await runTool(null, form({ slug: "research", topic: "Why did Kodak go bankrupt?" }))) as { runId?: string } | null;
  assert.ok(result?.runId);
  return result.runId;
}

test("Script with research attached writes from that research", async () => {
  const runId = await saveResearchRun(fixtures.userA.id);
  lastScriptCtx = null;
  const result = (await runTool(
    null,
    form({ slug: "script", topic: "Why did Kodak go bankrupt?", researchRunId: runId, researchTopic: "Why did Kodak go bankrupt?" }),
  )) as { ok?: boolean; fromResearch?: { runId: string; topic: string } } | null;
  assert.equal(result?.ok, true);
  const ctx = lastScriptCtx as Record<string, unknown> | null;
  assert.equal(ctx?.research, "digest:How Kodak lost to the camera it invented");
  assert.deepEqual(result?.fromResearch, { runId, topic: "Why did Kodak go bankrupt?" });
});

test("Another creator's research is never attached", async () => {
  const runId = await saveResearchRun(fixtures.userA.id);
  setMockSessionUser({ id: fixtures.userB.id });
  lastScriptCtx = null;
  const result = (await runTool(null, form({ slug: "script", topic: "Kodak", researchRunId: runId }))) as { ok?: boolean; fromResearch?: unknown } | null;
  assert.equal(result?.ok, true);
  const ctx = lastScriptCtx as Record<string, unknown> | null;
  assert.equal(ctx?.research, undefined);
  assert.equal(result?.fromResearch, undefined);
});

test("Produce the full Video from research: a progressive Video whose Research stage is the research", async () => {
  const runId = await saveResearchRun(fixtures.userA.id);
  lastCutInput = null;
  await assert.rejects(() => produceFromResearch(form({ researchRunId: runId })), new RegExp(`redirect:/videos/${fixtures.videoA.id}`));
  const input = lastCutInput as Record<string, unknown> | null;
  assert.equal(input?.topic, "Why did Kodak go bankrupt?");
  assert.equal(input?.kind, "next");
  assert.equal(input?.mode, "progressive");
  const seed = input?.seedResearch as { brief: { promise: string }; origin: { runId: string }; keyPoints: string[] };
  assert.equal(seed.brief.promise, "How Kodak lost to the camera it invented");
  assert.deepEqual(seed.keyPoints, ["Film paid the bills"]);
  assert.equal(seed.origin.runId, runId);

  lastCutInput = null;
  await assert.rejects(() => produceFromResearch(form({ researchRunId: runId, angle: "0" })), /redirect:\/videos\//);
  const angled = lastCutInput as Record<string, unknown> | null;
  assert.equal(angled?.topic, "The camera Kodak buried");
  assert.equal((angled?.seedResearch as { brief: { promise: string } }).brief.promise, "Why Kodak hid its own invention");
});

test("Produce from someone else's research goes back to Research and makes nothing", async () => {
  const runId = await saveResearchRun(fixtures.userA.id);
  setMockSessionUser({ id: fixtures.userB.id });
  lastCutInput = null;
  await assert.rejects(() => produceFromResearch(form({ researchRunId: runId })), /redirect:\/tools\/research/);
  assert.equal(lastCutInput, null);
});
