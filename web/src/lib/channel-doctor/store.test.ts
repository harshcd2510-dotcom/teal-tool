import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import { ChannelDoctorError } from "./errors.ts";
import {
  appendDoctorTurn,
  deleteDoctorThread,
  doctorThreadTitle,
  listDoctorMessages,
  listDoctorThreads,
  previewLine,
  renameDoctorThread,
} from "./store.ts";
import type { DoctorTurn } from "./types.ts";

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

const REQUIRED_TABLES = ["doctor_threads", "doctor_messages"] as const;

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
  const email = `doctor-${label}-${id.slice(0, 8)}@teal.test`;
  await db.insert(schema.users).values({ id, email, name: label });
  userIds.push(id);
  return id;
}

async function seedChannel(userId: string, title = "Chess Lab") {
  const [channel] = await db
    .insert(schema.channels)
    .values({
      userId,
      youtubeChannelId: `yt-${userId}`,
      title,
    })
    .returning({ id: schema.channels.id });
  assert.ok(channel);
  return channel.id;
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
      dbSkipReason = `Channel Doctor tables missing (${missing.join(", ")}). Run npm run db:migrate.`;
    }
  } catch (error) {
    dbSkipReason = isUnreachablePostgres(error)
      ? "Postgres unreachable"
      : `Channel Doctor store setup failed: ${error instanceof Error ? error.message : String(error)}`;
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

test("DB12 persist round-trip on owned channel", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("persist");
  const channelId = await seedChannel(userId);
  await appendDoctorTurn(
    {
      userId,
      channelId,
      question: "What’s my browse CTR?",
      memoryOn: true,
      turn: {
        class: "silence",
        answer: "There isn’t enough owned evidence yet. Channel Doctor will not invent lift.",
        claimIds: ["channel:ctr-median-silent"],
        silence: true,
        usedLlm: false,
      },
    },
    db,
  );
  const messages = await listDoctorMessages({ userId, channelId }, db);
  assert.equal(messages.length, 2);
  assert.equal(messages[0]?.role, "user");
  assert.equal(messages[0]?.body, "What’s my browse CTR?");
  assert.equal(messages[1]?.role, "doctor");
  assert.match(messages[1]?.body ?? "", /will not invent lift/);
  assert.deepEqual(messages[1]?.claimIds, ["channel:ctr-median-silent"]);
});

test("DB6 tenant isolation: User B cannot read User A’s Doctor thread", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userA = await seedUser("a");
  const userB = await seedUser("b");
  const channelA = await seedChannel(userA, "A Lab");
  const channelB = await seedChannel(userB, "B Lab");
  await appendDoctorTurn(
    {
      userId: userA,
      channelId: channelA,
      question: "What’s my browse CTR?",
      memoryOn: true,
      turn: {
        class: "lookup",
        answer: "Owned browse CTR is 4.2%. Not a forecast.",
        claimIds: ["channel:ctr-median"],
        silence: false,
        usedLlm: false,
      },
    },
    db,
  );
  await assert.rejects(
    () => listDoctorMessages({ userId: userB, channelId: channelA }, db),
    (error: unknown) => error instanceof ChannelDoctorError && error.code === "not_found",
  );
  const bMessages = await listDoctorMessages({ userId: userB, channelId: channelB }, db);
  assert.equal(bMessages.length, 0);
  const aMessages = await listDoctorMessages({ userId: userA, channelId: channelA }, db);
  assert.equal(aMessages.length, 2);
  assert.match(aMessages[1]?.body ?? "", /4\.2%/);
});

const TURN: DoctorTurn = {
  class: "ask",
  answer: "### 📈 Quick read\n**Shorts carry you.** Double down on chess puzzles.",
  claimIds: [],
  silence: false,
  usedLlm: false,
};

test("sessions: new chat (null) starts a second thread; undefined continues the latest", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("sessions");
  const channelId = await seedChannel(userId);
  const first = await appendDoctorTurn({ userId, channelId, threadId: null, question: "Give me a channel overview", turn: TURN, memoryOn: true }, db);
  const firstId = first[0]!.threadId;
  const second = await appendDoctorTurn({ userId, channelId, threadId: null, question: "What should I post next?", turn: TURN, memoryOn: true }, db);
  const secondId = second[0]!.threadId;
  assert.notEqual(firstId, secondId);

  // Continue the older chat by id.
  const again = await appendDoctorTurn({ userId, channelId, threadId: firstId, question: "And Shorts?", turn: TURN, memoryOn: true }, db);
  assert.equal(again.length, 4);
  // Question and answer share a created_at; the question must still come first.
  assert.deepEqual(again.map((m) => m.role), ["user", "doctor", "user", "doctor"]);
  assert.ok(again.every((m) => m.threadId === firstId));

  const threads = await listDoctorThreads({ userId, channelId }, db);
  assert.deepEqual(threads.map((row) => row.id), [firstId, secondId]);
  assert.equal(threads[0]?.title, "Give me a channel overview");
  assert.equal(threads[0]?.preview, "📈 Quick read");

  // No id = the most recently active chat.
  const latest = await listDoctorMessages({ userId, channelId }, db);
  assert.equal(latest[0]?.threadId, firstId);
  // A stale id reads as a new, empty chat and a turn on it starts a fresh thread.
  assert.deepEqual(await listDoctorMessages({ userId, channelId, threadId: "missing" }, db), []);
  const fresh = await appendDoctorTurn({ userId, channelId, threadId: "missing", question: "Hi", turn: TURN, memoryOn: true }, db);
  assert.ok(![firstId, secondId].includes(fresh[0]!.threadId));
});

test("sessions: search, rename and delete stay inside the owner", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userA = await seedUser("ra");
  const userB = await seedUser("rb");
  const channelA = await seedChannel(userA, "A Lab");
  const [msg] = await appendDoctorTurn({ userId: userA, channelId: channelA, threadId: null, question: "Why is my CTR low?", turn: TURN, memoryOn: true }, db);
  const threadId = msg!.threadId;

  assert.equal((await listDoctorThreads({ userId: userA, query: "puzzles" }, db)).length, 1);
  assert.equal((await listDoctorThreads({ userId: userA, query: "retention" }, db)).length, 0);
  assert.equal((await listDoctorThreads({ userId: userB }, db)).length, 0);

  assert.equal(await renameDoctorThread({ userId: userB, threadId, title: "Hacked" }, db), false);
  assert.equal(await renameDoctorThread({ userId: userA, threadId, title: "CTR fix" }, db), true);
  assert.equal((await listDoctorThreads({ userId: userA }, db))[0]?.title, "CTR fix");

  assert.equal(await deleteDoctorThread({ userId: userB, threadId }, db), false);
  assert.equal(await deleteDoctorThread({ userId: userA, threadId }, db), true);
  assert.equal((await listDoctorThreads({ userId: userA }, db)).length, 0);
});

test("chats without a connected channel are saved and stay after connecting", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("public");
  const other = await seedUser("public-other");
  const first = await appendDoctorTurn({ userId, channelId: null, threadId: null, question: "What should I post next?", turn: TURN, memoryOn: true }, db);
  const threadId = first[0]!.threadId;
  const follow = await appendDoctorTurn({ userId, channelId: null, threadId, question: "Give me a title for that", turn: TURN, memoryOn: true }, db);
  assert.equal(follow.length, 4);
  assert.ok(follow.every((m) => m.threadId === threadId));
  // A reload reopens the latest chat; another creator never sees it.
  assert.equal((await listDoctorMessages({ userId, channelId: null }, db))[0]?.threadId, threadId);
  assert.deepEqual(await listDoctorMessages({ userId: other, channelId: null, threadId }, db), []);
  assert.deepEqual((await listDoctorThreads({ userId, channelId: null }, db)).map((row) => row.id), [threadId]);

  // After Connect YouTube the earlier chat is still listed and can be continued.
  const channelId = await seedChannel(userId, "Public Lab");
  assert.deepEqual((await listDoctorThreads({ userId, channelId }, db)).map((row) => row.id), [threadId]);
  const later = await appendDoctorTurn({ userId, channelId, threadId, question: "And Shorts?", turn: TURN, memoryOn: true }, db);
  assert.equal(later.length, 6);
});

test("titles and previews read cleanly", () => {
  assert.equal(doctorThreadTitle("  Short one \nsecond line"), "Short one");
  assert.equal(doctorThreadTitle("x".repeat(80)).length, 60);
  assert.equal(previewLine("---\n## 🎯 The plan\n- do it"), "🎯 The plan");
  assert.equal(previewLine("| a | b |"), "a  b");
});
