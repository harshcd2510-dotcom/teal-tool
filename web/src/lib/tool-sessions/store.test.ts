import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import {
  deleteToolSession,
  listToolSessions,
  loadToolRun,
  loadToolSession,
  renameToolSession,
  saveToolRun,
  TOOL_RUNS_PER_SESSION,
} from "./store.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
config({ path: join(root, ".env.local") });
config({ path: join(root, ".env") });
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgres://teal:teal@localhost:5432/teal";
}

let sqlClient: ReturnType<typeof postgres> | null = null;
let db: ReturnType<typeof drizzle<typeof schema>>;
let dbSkipReason: string | null = null;
const userIds: string[] = [];

const REQUIRED_TABLES = ["tool_sessions", "tool_runs"] as const;

function isUnreachablePostgres(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const message = "message" in error ? String(error.message) : "";
  return (
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "EPIPE" ||
    /connect(ion)? (econnrefused|refused|timed out|timeout)/i.test(message) ||
    /getaddrinfo/i.test(message)
  );
}

function skipUnlessStoreReady(t: TestContext): boolean {
  if (dbSkipReason) {
    t.skip(dbSkipReason);
    return false;
  }
  return true;
}

async function seedUser(label: string) {
  const id = crypto.randomUUID();
  const email = `tools-${label}-${id.slice(0, 8)}@teal.test`;
  await db.insert(schema.users).values({ id, email, name: label });
  userIds.push(id);
  return id;
}

before(async () => {
  try {
    sqlClient = postgres(process.env.DATABASE_URL!, { max: 4, prepare: false });
    db = drizzle(sqlClient, { schema });
    const tables = await sqlClient<{ name: string }[]>`
      select tablename as name from pg_tables where schemaname = 'public'
    `;
    const names = new Set(tables.map((row) => row.name));
    const missing = REQUIRED_TABLES.filter((name) => !names.has(name));
    if (missing.length > 0) {
      dbSkipReason = `Tool session tables missing (${missing.join(", ")}). Run npm run db:migrate.`;
    }
  } catch (error) {
    dbSkipReason = isUnreachablePostgres(error)
      ? "Postgres unreachable"
      : `Tool session store setup failed: ${error instanceof Error ? error.message : String(error)}`;
  }
});

after(async () => {
  if (sqlClient && userIds.length > 0) {
    for (const id of userIds) {
      await db.delete(schema.users).where(eq(schema.users.id, id));
    }
  }
  if (sqlClient) await sqlClient.end({ timeout: 5 });
  const { endDb } = await import("../db/index.ts");
  await endDb();
});

test("a first run creates a session; the next run in it appends", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("runs");
  const first = await saveToolRun(
    { userId, channelId: null, tool: "script", sessionId: null, topic: "Explain the Sicilian in 60 seconds", inputs: { lengthKey: "auto" }, output: { sections: [1] } },
    db,
  );
  const second = await saveToolRun(
    { userId, channelId: null, tool: "script", sessionId: first.sessionId, topic: "Shorter hook", inputs: {}, output: { sections: [2] } },
    db,
  );
  assert.equal(second.sessionId, first.sessionId);
  const session = await loadToolSession<{ sections: number[] }>({ userId, sessionId: first.sessionId }, db);
  assert.equal(session?.title, "Explain the Sicilian in 60 seconds");
  assert.deepEqual(session?.runs.map((run) => run.output.sections[0]), [2, 1]);

  // A session of another tool, or a stale id, starts a new session instead.
  const other = await saveToolRun(
    { userId, channelId: null, tool: "packaging", sessionId: first.sessionId, topic: "Chess packaging", inputs: {}, output: {} },
    db,
  );
  assert.notEqual(other.sessionId, first.sessionId);
  const list = await listToolSessions({ userId }, db);
  assert.deepEqual(list.map((row) => [row.tool, row.runCount, row.preview]), [
    ["packaging", 1, "Chess packaging"],
    ["script", 2, "Shorter hook"],
  ]);
  assert.equal((await listToolSessions({ userId, tool: "script" }, db)).length, 1);
  assert.equal((await listToolSessions({ userId, query: "sicilian" }, db)).length, 1);
});

test("runs are capped per session", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("cap");
  let sessionId: string | null = null;
  for (let i = 0; i < TOOL_RUNS_PER_SESSION + 2; i += 1) {
    ({ sessionId } = await saveToolRun({ userId, channelId: null, tool: "ideas", sessionId, topic: `Idea ${i}`, inputs: {}, output: i }, db));
  }
  const session = await loadToolSession<number>({ userId, sessionId: sessionId! }, db);
  assert.equal(session?.runs.length, TOOL_RUNS_PER_SESSION);
  assert.equal(session?.runs[0]?.output, TOOL_RUNS_PER_SESSION + 1);
});

test("other creators cannot read, rename, delete or append", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userA = await seedUser("a");
  const userB = await seedUser("b");
  const { sessionId } = await saveToolRun({ userId: userA, channelId: null, tool: "script", topic: "Mine", inputs: {}, output: {} }, db);
  assert.equal(await loadToolSession({ userId: userB, sessionId }, db), null);
  assert.equal(await renameToolSession({ userId: userB, sessionId, title: "x" }, db), false);
  assert.equal(await deleteToolSession({ userId: userB, sessionId }, db), false);
  const hijack = await saveToolRun({ userId: userB, channelId: null, tool: "script", sessionId, topic: "Theirs", inputs: {}, output: {} }, db);
  assert.notEqual(hijack.sessionId, sessionId);
  assert.equal((await loadToolSession({ userId: userA, sessionId }, db))?.runs.length, 1);

  assert.equal(await renameToolSession({ userId: userA, sessionId, title: "Renamed" }, db), true);
  assert.equal((await loadToolSession({ userId: userA, sessionId }, db))?.title, "Renamed");
  assert.equal(await deleteToolSession({ userId: userA, sessionId }, db), true);
  assert.equal(await loadToolSession({ userId: userA, sessionId }, db), null);
});

test("one saved run loads only for its owner and, when asked, only for its tool", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const owner = await seedUser("run-owner");
  const other = await seedUser("run-other");
  const saved = await saveToolRun(
    { userId: owner, channelId: null, tool: "research", sessionId: null, topic: "Kodak", inputs: {}, output: { research: { topic: "Kodak" } } },
    db,
  );
  const run = await loadToolRun<{ research: { topic: string } }>({ userId: owner, runId: saved.runId, tool: "research" }, db);
  assert.equal(run?.output.research.topic, "Kodak");
  assert.equal(run?.sessionId, saved.sessionId);
  assert.equal(run?.tool, "research");
  assert.equal(await loadToolRun({ userId: other, runId: saved.runId }, db), null, "another creator's run");
  assert.equal(await loadToolRun({ userId: owner, runId: saved.runId, tool: "script" }, db), null, "a run of another tool");
  assert.equal(await loadToolRun({ userId: owner, runId: "" }, db), null);
});
