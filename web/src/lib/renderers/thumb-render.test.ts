import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { runMetered } from "@/lib/metering/context";
import { creditBalance } from "@/lib/metering/credits";
import { poolStatus, recordSettled } from "@/lib/metering/ledger";
import { ImageRenderError } from "./replicate.ts";
import { renderThumbnail, type ImageRenderDeps } from "./image.ts";
import { bestThumbPrice } from "./image-support.ts";
import type { ImageModelId } from "./image-models.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

const ENV_KEYS = [
  "TEAL_IMAGE_GENERATION",
  "TEAL_IMAGE_RENDERER",
  "TEAL_IMAGE_MODEL",
  "REPLICATE_API_TOKEN",
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
  "TEAL_LLM_BUDGET_OVERRIDE",
  "TEAL_DEFAULT_PLAN",
] as const;
const savedEnv: Record<string, string | undefined> = {};

async function clear() {
  const db = getDb();
  await db.delete(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
  await db.delete(schema.creditHolds).where(eq(schema.creditHolds.userId, fixtures.userA.id));
  await db.delete(schema.creditPeriods).where(eq(schema.creditPeriods.userId, fixtures.userA.id));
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
    TEAL_DEFAULT_PLAN: "starter", // 50 credits, $0.30/day
  });
  delete process.env.TEAL_IMAGE_MODEL;
  delete process.env.OPENROUTER_API_KEY;
  await clear();
});
after(async () => {
  await clear();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await cleanup();
});

function fakeDeps(fail: Partial<Record<ImageModelId, "unbilled" | "billed" | "billed-once">> = {}) {
  const calls: ImageModelId[] = [];
  const deps: ImageRenderDeps = {
    generate: async (id) => {
      calls.push(id);
      if (fail[id] === "billed-once" && calls.filter((call) => call === id).length === 1) {
        throw new ImageRenderError("Image generation failed.", `${id} lost output`, true);
      }
      if (fail[id] === "unbilled") throw new ImageRenderError("Image generation failed.", `${id} down`);
      if (fail[id] === "billed") throw new ImageRenderError("Image generation failed.", `${id} lost output`, true);
      return { bytes: Buffer.from(`png-${id}`), contentType: "image/png" };
    },
    optimize: async (input) => input,
    putObject: async () => undefined,
  };
  return { calls, deps };
}

const spec = { promise: "Graphic payoff", textOnThumb: "PAYOFF" };
const asCreator = <T>(fn: () => Promise<T>) => runMetered(fixtures.userA.id, fn);

async function creditRows() {
  return getDb()
    .select()
    .from(schema.aiSpendEvents)
    .where(and(eq(schema.aiSpendEvents.userId, fixtures.userA.id), eq(schema.aiSpendEvents.pool, "credits")));
}

test("best: Flare renders, 4 credits are charged and the usage pool is untouched", async () => {
  const { calls, deps } = fakeDeps();
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "best" }, deps),
  );
  assert.equal(result.status, "ready");
  assert.equal(result.status === "ready" && result.model, "flare-high");
  assert.equal(result.creditsCharged, 4);
  assert.deepEqual(calls, ["flare-high"]);
  const balance = await creditBalance(fixtures.userA.id);
  assert.equal(balance.used, 4);
  assert.equal(balance.held, 0);
  assert.equal((await poolStatus(fixtures.userA.id)).monthLeftPct, 100);
  const rows = await creditRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.status, "ok");
});

test("best: Flare fails → credits refunded and Grok makes it from the pool", async () => {
  const { calls, deps } = fakeDeps({ "flare-high": "unbilled" });
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "best" }, deps),
  );
  assert.equal(result.status, "ready");
  assert.equal(result.status === "ready" && result.model, "grok");
  assert.equal(result.creditsCharged, 0);
  assert.deepEqual(calls, ["flare-high", "grok"]);
  const balance = await creditBalance(fixtures.userA.id);
  assert.deepEqual([balance.used, balance.held, balance.left], [0, 0, 50]);
  assert.ok((await poolStatus(fixtures.userA.id)).monthLeftPct < 100);
});

test("best: a Flare render billed but not delivered is still refunded to the creator", async () => {
  const { deps } = fakeDeps({ "flare-high": "billed" });
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "best" }, deps),
  );
  assert.equal(result.status, "ready");
  assert.equal(result.creditsCharged, 0);
  assert.equal((await creditBalance(fixtures.userA.id)).used, 0);
  // Our cost is still recorded.
  const rows = await creditRows();
  assert.equal(rows[0]!.status, "error");
  assert.ok(rows[0]!.actualMicros! > 0);
});

test("best: every model fails → nothing charged, honest error", async () => {
  const { calls, deps } = fakeDeps({ "flare-high": "unbilled", grok: "unbilled", "gpt-medium": "unbilled" });
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "best" }, deps),
  );
  assert.equal(result.status, "deferred");
  assert.equal(result.creditsCharged, 0);
  assert.deepEqual(calls, ["flare-high", "grok", "gpt-medium"]);
  assert.equal((await creditBalance(fixtures.userA.id)).left, 50);
});

test("best without an OpenAI key skips Flare and uses the best photo model at its price", async () => {
  process.env.OPENAI_API_KEY = "";
  const { calls, deps } = fakeDeps();
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "best" }, deps),
  );
  assert.equal(result.status === "ready" && result.model, "best-photo");
  assert.deepEqual(calls, ["best-photo"]);
  assert.equal((await creditBalance(fixtures.userA.id)).used, 9);
});

test("no OpenAI key: plain Best is Flare through OpenRouter, 4 credits, booked to OpenRouter", async () => {
  process.env.OPENAI_API_KEY = "";
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  const { calls, deps } = fakeDeps();
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "best" }, deps),
  );
  assert.equal(result.status === "ready" && result.model, "flare-high");
  assert.deepEqual(calls, ["flare-high"]);
  assert.equal((await creditBalance(fixtures.userA.id)).used, 4);
  const [row] = await getDb().select().from(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
  assert.equal(row!.provider, "openrouter");
  assert.equal(row!.model, "openai/gpt-5.4-image-2");
});

test("best with no best model available holds no credits", async () => {
  process.env.OPENAI_API_KEY = "";
  process.env.REPLICATE_API_TOKEN = "";
  delete process.env.OPENROUTER_API_KEY;
  const { calls, deps } = fakeDeps();
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "best" }, deps),
  );
  assert.equal(result.creditsCharged, 0);
  assert.ok(!calls.includes("best-photo") && !calls.includes("flare-high"));
  assert.equal((await creditBalance(fixtures.userA.id)).left, 50);
});

test("best with too few credits: the button refuses, the package falls back to standard", async () => {
  await creditBalance(fixtures.userA.id);
  await getDb()
    .update(schema.creditPeriods)
    .set({ used: 47 })
    .where(eq(schema.creditPeriods.userId, fixtures.userA.id));
  const refused = fakeDeps();
  const r1 = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "best", noCredits: "refuse" }, refused.deps),
  );
  assert.equal(r1.status, "deferred");
  assert.match(r1.status === "deferred" ? r1.reason : "", /credits/i);
  assert.equal(refused.calls.length, 0);

  const fallback = fakeDeps();
  const r2 = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "best", noCredits: "standard" }, fallback.deps),
  );
  assert.equal(r2.status === "ready" && r2.model, "grok");
  assert.equal((await creditBalance(fixtures.userA.id)).used, 47);
});

test("standard: Grok fails → GPT Image Medium", async () => {
  const { calls, deps } = fakeDeps({ grok: "unbilled" });
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "standard", model: "grok" }, deps),
  );
  assert.equal(result.status === "ready" && result.model, "gpt-medium");
  assert.deepEqual(calls, ["grok", "gpt-medium"]);
});

test("standard: a provider without a key is skipped", async () => {
  process.env.OPENAI_API_KEY = "";
  const { calls, deps } = fakeDeps();
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "standard", model: "gpt-medium" }, deps),
  );
  assert.equal(result.status === "ready" && result.model, "grok");
  assert.deepEqual(calls, ["grok"]);
});

test("standard: a low pool starts on GPT Image Medium", async () => {
  await asCreator(() =>
    recordSettled({ provider: "deepseek", model: "x", task: "script", tier: "instant", status: "ok", actualUsd: 0.25, promptTokens: 0, completionTokens: 0, note: "t" }),
  );
  const { calls, deps } = fakeDeps();
  await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "standard", model: "grok" }, deps),
  );
  assert.deepEqual(calls, ["gpt-medium"]);
});

test("standard: a used-up pool refuses before any provider call", async () => {
  await asCreator(() =>
    recordSettled({ provider: "deepseek", model: "x", task: "script", tier: "instant", status: "ok", actualUsd: 0.3, promptTokens: 0, completionTokens: 0, note: "t" }),
  );
  const { calls, deps } = fakeDeps();
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "standard", model: "grok" }, deps),
  );
  assert.equal(result.status, "deferred");
  assert.match(result.status === "deferred" ? result.reason : "", /today's usage/i);
  assert.equal(calls.length, 0);
});

test("there is no one-Generate cap: repeated standard renders keep working while the pool allows", async () => {
  const { calls, deps } = fakeDeps();
  for (const packageId of ["p1", "p2", "p3"]) {
    const r = await asCreator(() =>
      renderThumbnail({ videoId: "v1", packageId, spec, tier: "standard", model: "grok" }, deps),
    );
    assert.equal(r.status, "ready");
  }
  assert.equal(calls.length, 3);
});

async function spendRows() {
  return getDb()
    .select()
    .from(schema.aiSpendEvents)
    .where(eq(schema.aiSpendEvents.userId, fixtures.userA.id))
    .orderBy(schema.aiSpendEvents.createdAt);
}

test("free retry: a billed failure retries the same model once, off the usage pool", async () => {
  const { calls, deps } = fakeDeps({ grok: "billed-once" });
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "standard", model: "grok" }, deps),
  );
  assert.equal(result.status === "ready" && result.model, "grok");
  assert.deepEqual(calls, ["grok", "grok"]);
  const rows = await spendRows();
  assert.deepEqual(
    rows.map((row) => [row.pool, row.status]),
    [
      ["usage", "error"],
      ["system", "ok"],
    ],
  );
  assert.match(rows[1]!.note ?? "", /free retry/);
});

test("free retry: an unbilled failure gets none and falls back on the pool", async () => {
  const { calls, deps } = fakeDeps({ grok: "unbilled" });
  await asCreator(() => renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "standard", model: "grok" }, deps));
  assert.deepEqual(calls, ["grok", "gpt-medium"]);
  assert.deepEqual((await spendRows()).map((row) => row.pool), ["usage", "usage"]);
});

test("free retry: only one per render, then the fallback is on the pool", async () => {
  const { calls, deps } = fakeDeps({ grok: "billed" });
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "standard", model: "grok" }, deps),
  );
  assert.equal(result.status === "ready" && result.model, "gpt-medium");
  assert.deepEqual(calls, ["grok", "grok", "gpt-medium"]);
  assert.deepEqual((await spendRows()).map((row) => row.pool), ["usage", "system", "usage"]);
});

test("free retry: runs even when the billed failure used up the pool", async () => {
  // $0.25 of Starter's $0.30 day: a low pool starts on GPT Image Medium ($0.03), which then fits only once.
  await asCreator(() =>
    recordSettled({ provider: "deepseek", model: "x", task: "script", tier: "instant", status: "ok", actualUsd: 0.25, promptTokens: 0, completionTokens: 0, note: "t" }),
  );
  const { calls, deps } = fakeDeps({ "gpt-medium": "billed-once" });
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec, tier: "standard", model: "grok" }, deps),
  );
  assert.equal(result.status, "ready");
  assert.deepEqual(calls, ["gpt-medium", "gpt-medium"]);
});

const FACE = {
  refs: [
    { kind: "front" as const, r2Key: "identity/u/front" },
    { kind: "three_quarter" as const, r2Key: "identity/u/three_quarter" },
    { kind: "smile" as const, r2Key: "identity/u/smile" },
  ],
  faceSize: "Large",
  style: ["Colors and motifs: navy and gold"],
};

function recordingDeps() {
  const calls: Array<{ id: ImageModelId; prompt: string; refKeys?: string[] }> = [];
  const deps: ImageRenderDeps = {
    generate: async (id, input) => {
      calls.push({ id, prompt: input.prompt, refKeys: input.refKeys });
      return { bytes: Buffer.from(`png-${id}`), contentType: "image/png", usd: 0.039 };
    },
    optimize: async (input) => input,
    putObject: async () => undefined,
  };
  return { calls, deps };
}

test("face: a face-ready spec with an approved face sends the photos to the face model, never Grok", async () => {
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  const { calls, deps } = recordingDeps();
  const result = await asCreator(() =>
    renderThumbnail(
      { videoId: "v1", packageId: "p1", spec: { ...spec, identity: "face_ready" }, tier: "standard", model: "grok", face: FACE },
      deps,
    ),
  );
  assert.equal(result.status, "ready");
  assert.equal(result.status === "ready" && result.face, true);
  assert.deepEqual(calls.map((call) => call.id), ["face"]);
  assert.deepEqual(calls[0]!.refKeys, FACE.refs.map((ref) => ref.r2Key));
  assert.match(calls[0]!.prompt, /same person/);
  assert.match(calls[0]!.prompt, /navy and gold/);
  assert.doesNotMatch(calls[0]!.prompt, /no creator likeness/i);
  const [row] = await getDb().select().from(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
  assert.equal(row!.provider, "openrouter");
  assert.equal(row!.actualMicros, 39_000, "OpenRouter's billed cost settles the ledger");
});

test("face: OpenRouter down → Replicate's face model, still with the photos", async () => {
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  const calls: Array<{ id: ImageModelId; refKeys?: string[] }> = [];
  const deps: ImageRenderDeps = {
    generate: async (id, input) => {
      calls.push({ id, refKeys: input.refKeys });
      if (id === "face") throw new ImageRenderError("Image generation failed.", "face down");
      return { bytes: Buffer.from("png"), contentType: "image/png" };
    },
    optimize: async (input) => input,
    putObject: async () => undefined,
  };
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec: { ...spec, identity: "face_ready" }, tier: "standard", face: FACE }, deps),
  );
  assert.equal(result.status === "ready" && result.model, "face-replicate");
  assert.deepEqual(calls.map((call) => call.id), ["face", "face-replicate"]);
  assert.equal(calls[1]!.refKeys?.length, 3);
});

test("face: both face models fail → honest failure, no faceless or invented-face fallback", async () => {
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  const { calls, deps } = fakeDeps({ face: "unbilled", "face-replicate": "unbilled" });
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec: { ...spec, identity: "face_ready" }, tier: "standard", face: FACE }, deps),
  );
  assert.equal(result.status, "deferred");
  assert.deepEqual(calls, ["face", "face-replicate"]);
});

test("face: a graphic-only spec stays graphic even when the face is approved", async () => {
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  const { calls, deps } = recordingDeps();
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec: { ...spec, identity: "graphic_only" }, tier: "standard", face: FACE }, deps),
  );
  assert.equal(result.status === "ready" && result.face, false);
  assert.equal(calls[0]!.id, "grok");
  assert.equal(calls[0]!.refKeys, undefined);
  assert.match(calls[0]!.prompt, /no creator likeness/i);
});

test("face: no face resolved (off, unapproved) → graphic-only, photos never sent", async () => {
  const { calls, deps } = recordingDeps();
  await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec: { ...spec, identity: "face_ready" }, tier: "standard", face: null }, deps),
  );
  assert.equal(calls[0]!.refKeys, undefined);
  assert.match(calls[0]!.prompt, /no creator likeness/i);
});

test("face: Best goes to the best photo model, with the photos, at its own credit price", async () => {
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  const { calls, deps } = recordingDeps();
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec: { ...spec, identity: "face_ready" }, tier: "best", face: FACE }, deps),
  );
  assert.equal(result.status === "ready" && result.model, "best-photo");
  assert.equal(result.creditsCharged, 9);
  assert.deepEqual(calls.map((call) => call.id), ["best-photo"], "never Flare, which can't see the photos");
  assert.deepEqual(calls[0]!.refKeys, FACE.refs.map((ref) => ref.r2Key));
  assert.equal((await creditBalance(fixtures.userA.id)).used, 9);
});

test("face: the best photo model fails → credits refunded, a standard photo model makes it", async () => {
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  const calls: ImageModelId[] = [];
  const deps: ImageRenderDeps = {
    generate: async (id) => {
      calls.push(id);
      if (id === "best-photo") throw new ImageRenderError("Image generation failed.", "down");
      return { bytes: Buffer.from("png"), contentType: "image/png" };
    },
    optimize: async (input) => input,
    putObject: async () => undefined,
  };
  const result = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec: { ...spec, identity: "face_ready" }, tier: "best", face: FACE }, deps),
  );
  assert.equal(result.status === "ready" && result.model, "face");
  assert.equal(result.creditsCharged, 0);
  assert.deepEqual(calls, ["best-photo", "face"]);
  const balance = await creditBalance(fixtures.userA.id);
  assert.deepEqual([balance.used, balance.held], [0, 0]);
});

test("face: with 5 credits left, Best refuses the 9-credit face render; Produce makes it on a standard photo model", async () => {
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  await creditBalance(fixtures.userA.id);
  await getDb().update(schema.creditPeriods).set({ used: 45 }).where(eq(schema.creditPeriods.userId, fixtures.userA.id));
  const faceSpec = { ...spec, identity: "face_ready" };
  const refused = recordingDeps();
  const r1 = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec: faceSpec, tier: "best", noCredits: "refuse", face: FACE }, refused.deps),
  );
  assert.equal(r1.status === "deferred" && r1.reason, "A best thumbnail needs 9 credits.");
  assert.equal(refused.calls.length, 0);
  const fallback = recordingDeps();
  const r2 = await asCreator(() =>
    renderThumbnail({ videoId: "v1", packageId: "p1", spec: faceSpec, tier: "best", noCredits: "standard", face: FACE }, fallback.deps),
  );
  assert.equal(r2.status === "ready" && r2.model, "face");
  assert.equal((await creditBalance(fixtures.userA.id)).used, 45);
});

test("Best price follows capability: photo models for a face, Flare first for a plain thumbnail", () => {
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  assert.equal(bestThumbPrice(true), 9);
  assert.equal(bestThumbPrice(false), 4, "a plain Best stays on Flare when there is an OpenAI key");
  process.env.OPENAI_API_KEY = "";
  assert.equal(bestThumbPrice(false), 4, "no OpenAI key: a plain Best is Flare through OpenRouter");
  delete process.env.OPENROUTER_API_KEY;
  assert.equal(bestThumbPrice(false), 9, "no OpenRouter either: the best photo model");
  delete process.env.REPLICATE_API_TOKEN;
  assert.equal(bestThumbPrice(false), null);
  assert.equal(bestThumbPrice(true), null);
});
