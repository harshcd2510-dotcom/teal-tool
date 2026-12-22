import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { like } from "drizzle-orm";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import { ensureThumbStyleNotes, styleNotesFor, visionDescriber, visionRequestBody } from "./thumb-style.ts";
import { getFreshPublicCache, putPublicCache, type LibraryDb } from "./store.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
config({ path: join(root, ".env.local") });
config({ path: join(root, ".env") });
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgres://teal:teal@localhost:5432/teal";
}

let sqlClient: ReturnType<typeof postgres> | null = null;
let db: LibraryDb;
let dbSkipReason: string | null = null;

function skipUnlessStoreReady(t: TestContext): boolean {
  if (dbSkipReason) {
    t.skip(dbSkipReason);
    return false;
  }
  return true;
}

before(async () => {
  try {
    sqlClient = postgres(process.env.DATABASE_URL!, { max: 1 });
    db = drizzle(sqlClient, { schema });
    await sqlClient`select 1`;
  } catch {
    if (sqlClient) await sqlClient.end({ timeout: 5 }).catch(() => undefined);
    sqlClient = null;
    dbSkipReason = "Postgres unreachable";
  }
});

after(async () => {
  if (!dbSkipReason) {
            await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "RLSTYLE%"));
  }
  if (sqlClient) await sqlClient.end({ timeout: 5 });
});

test("RL41 vision request sends the thumbnail as an image, not just text", () => {
  const body = visionRequestBody("gemini-2.5-flash", "https://i.ytimg.com/vi/abc/hqdefault.jpg", "Big title") as {
    messages: Array<{ role: string; content: unknown }>;
  };
  const user = body.messages.find((m) => m.role === "user")!;
  assert.ok(Array.isArray(user.content));
  assert.deepEqual((user.content as Array<{ type: string }>).map((part) => part.type), ["text", "image_url"]);
  assert.equal((user.content as Array<{ image_url?: { url: string } }>)[1]!.image_url!.url, "https://i.ytimg.com/vi/abc/hqdefault.jpg");
});

test("RL41 no vision key → no describer (falls back to title + link)", () => {
  const keys = ["GEMINI_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  try {
    assert.equal(visionDescriber({ allowed: async () => true }), null);
    process.env.GEMINI_API_KEY = "k";
    assert.notEqual(visionDescriber({ allowed: async () => true }), null);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test("RL41 OpenRouter key alone enables vision through OpenRouter, recorded as openrouter", async () => {
  const keys = ["GEMINI_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "TEAL_OPENROUTER_PRIVACY"] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  process.env.OPENROUTER_API_KEY = "or-key";
  const originalFetch = globalThis.fetch;
  let url = "";
  let sent: Record<string, unknown> = {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    url = String(input);
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ choices: [{ message: { content: "Red arrow" } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.004 } }));
  }) as typeof fetch;
  const recorded: Array<{ provider: string; actualUsd: number | null }> = [];
  try {
    const describe = visionDescriber({ allowed: async () => true, record: async (e) => { recorded.push(e); } })!;
    assert.equal(await describe("https://i.ytimg.com/vi/abc/hqdefault.jpg", "T"), "Red arrow");
    assert.match(url, /^https:\/\/openrouter\.ai\/api\/v1\/chat\/completions$/);
    assert.match(String(sent.model), /\//, "OpenRouter models are vendor/model ids");
    assert.deepEqual(sent.provider, { data_collection: "deny", zdr: true });
    assert.equal(recorded[0]?.provider, "openrouter");
    assert.equal(recorded[0]?.actualUsd, 0.004);
  } finally {
    globalThis.fetch = originalFetch;
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test("Gemini vision does not send an OpenRouter provider object", async () => {
  const keys = ["GEMINI_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  process.env.GEMINI_API_KEY = "k";
  const originalFetch = globalThis.fetch;
  let sent: Record<string, unknown> = {};
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ choices: [{ message: { content: "x" } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 9 } }));
  }) as typeof fetch;
  const recorded: Array<{ actualUsd: number | null }> = [];
  try {
    const describe = visionDescriber({ allowed: async () => true, record: async (e) => { recorded.push(e); } })!;
    assert.equal(await describe("https://i.ytimg.com/vi/abc/hqdefault.jpg", "T"), "x");
    assert.equal(sent.provider, undefined);
    assert.notEqual(recorded[0]?.actualUsd, 9);
  } finally {
    globalThis.fetch = originalFetch;
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test("RL41 only YouTube image hosts are sent to the vision model", async () => {
  const saved = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "k";
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls += 1; return new Response(JSON.stringify({ choices: [{ message: { content: "x" } }] })); }) as typeof fetch;
  try {
    const describe = visionDescriber({ allowed: async () => true, record: async () => undefined })!;
    assert.equal(await describe("http://169.254.169.254/latest/meta-data", "T"), null);
    assert.equal(await describe("https://evil.example/x.jpg", "T"), null);
    assert.equal(calls, 0);
    assert.equal(await describe("https://i.ytimg.com/vi/abc/hqdefault.jpg", "T"), "x");
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (saved === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = saved;
  }
});

test("RL41 style notes are described once, cached on the public row, capped per call", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const ids = ["RLSTYLE0001", "RLSTYLE0002", "RLSTYLE0003"];
  for (const id of ids) await putPublicCache(db, { youtubeId: id, kind: "video", title: `T ${id}`, thumbUrl: `https://i.ytimg.com/vi/${id}/hq.jpg`, snippetJson: { title: `T ${id}` } });
  const rows = (await Promise.all(ids.map((id) => getFreshPublicCache(db, id)))).filter((r) => r != null);
  let calls = 0;
  const describer = async (url: string) => { calls += 1; return `Bold red text, shocked face (${url.slice(-12)})`; };
  const first = await ensureThumbStyleNotes(db, rows, describer, 2);
  assert.equal(calls, 2);
  assert.equal(Object.keys(first).length, 2);
  const again = await ensureThumbStyleNotes(db, (await Promise.all(ids.map((id) => getFreshPublicCache(db, id)))).filter((r) => r != null), describer, 4);
  assert.equal(calls, 3, "only the one without a note is described");
  assert.equal(Object.keys(again).length, 3);
  const row = await getFreshPublicCache(db, "RLSTYLE0001");
  assert.match(row?.styleNote ?? "", /Bold red text/);
});

test("RL41 a failing describer never breaks Produce", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  await putPublicCache(db, { youtubeId: "RLSTYLE0009", kind: "video", title: "T", thumbUrl: "https://i.ytimg.com/vi/x/hq.jpg" });
  const row = await getFreshPublicCache(db, "RLSTYLE0009");
  const out = await ensureThumbStyleNotes(db, [row!], async () => { throw new Error("vision down"); }, 4);
  assert.deepEqual(out, {});
});

test("RL41 re-ingest keeps the style note while the thumbnail is unchanged, drops it when it changes", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const id = "RLSTYLE0020";
  await putPublicCache(db, { youtubeId: id, kind: "video", title: "T", thumbUrl: "https://i.ytimg.com/vi/a/hq.jpg", snippetJson: { title: "T" } });
  await ensureThumbStyleNotes(db, [(await getFreshPublicCache(db, id))!], async () => "Neon green arrow", 4);
  await putPublicCache(db, { youtubeId: id, kind: "video", title: "T2", thumbUrl: "https://i.ytimg.com/vi/a/hq.jpg", snippetJson: { title: "T2" } });
  assert.equal((await getFreshPublicCache(db, id))?.styleNote, "Neon green arrow");
  await putPublicCache(db, { youtubeId: id, kind: "video", title: "T3", thumbUrl: "https://i.ytimg.com/vi/b/hq.jpg", snippetJson: { title: "T3" } });
  assert.equal((await getFreshPublicCache(db, id))?.styleNote ?? null, null);
});

test("FIX-I1 vision is budget-gated and every call is recorded on the spend ledger", async () => {
  const saved = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "k";
  let fetched = 0;
  const blockedFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetched += 1;
    return new Response("{}");
  }) as typeof fetch;
  try {
    const blocked = visionDescriber({ allowed: async () => false, record: async () => undefined })!;
    assert.equal(await blocked("https://i.ytimg.com/vi/abc/hqdefault.jpg", "T"), null);
    assert.equal(fetched, 0);
  } finally {
    globalThis.fetch = blockedFetch;
  }
  const recorded: Array<{ provider: string; status: string; task: string }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: "Bold yellow text" } }], usage: { prompt_tokens: 900, completion_tokens: 40 } }))) as typeof fetch;
  try {
    const describe = visionDescriber({ allowed: async () => true, record: async (entry) => { recorded.push(entry); } })!;
    assert.equal(await describe("https://i.ytimg.com/vi/abc/hqdefault.jpg", "T"), "Bold yellow text");
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0]!.provider, "gemini");
    assert.equal(recorded[0]!.status, "ok");
    assert.equal(recorded[0]!.task, "thumbnail");
  } finally {
    globalThis.fetch = originalFetch;
    if (saved === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = saved;
  }
});

test("FIX-I1 a thumbnail the model can't describe is remembered and not retried", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  await putPublicCache(db, { youtubeId: "RLSTYLE0030", kind: "video", title: "T", thumbUrl: "https://i.ytimg.com/vi/c/hq.jpg" });
  let calls = 0;
  const describer = async () => { calls += 1; return null; };
  await ensureThumbStyleNotes(db, [(await getFreshPublicCache(db, "RLSTYLE0030"))!], describer, 4);
  await ensureThumbStyleNotes(db, [(await getFreshPublicCache(db, "RLSTYLE0030"))!], describer, 4);
  assert.equal(calls, 1);
});

test("FIX-I2 cached notes are read without describing when description is off", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  await putPublicCache(db, { youtubeId: "RLSTYLE0040", kind: "video", title: "T", thumbUrl: "https://i.ytimg.com/vi/d/hq.jpg" });
  let calls = 0;
  const describer = async () => { calls += 1; return "note"; };
  const row = (await getFreshPublicCache(db, "RLSTYLE0040"))!;
  assert.deepEqual(await styleNotesFor(db, [row], { describe: false, describer }), {});
  assert.equal(calls, 0);
  assert.deepEqual(await styleNotesFor(db, [row], { describe: true, describer }), { RLSTYLE0040: "note" });
  assert.equal(calls, 1);
});
