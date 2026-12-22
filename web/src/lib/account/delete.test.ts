import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import {
  DELETE_CONFIRM_PHRASE,
  accountR2Prefixes,
  confirmMatches,
  deleteAccount,
  drainR2PurgeQueue,
  revokeGoogleGrant,
} from "./delete.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  await cleanup();
});

/** Every table with a column that points at a user, found from the live database, not a hand list. */
async function userLinkedColumns(): Promise<Array<{ table: string; column: string; rule: string }>> {
  const rows = await getDb().execute(sql`
    SELECT kcu.table_name AS "table", kcu.column_name AS "column", rc.delete_rule AS rule
    FROM information_schema.referential_constraints rc
    JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = rc.constraint_name
    JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = rc.constraint_name
    WHERE ccu.table_name = 'user' AND kcu.table_schema = 'public'
  `);
  return rows as unknown as Array<{ table: string; column: string; rule: string }>;
}

test("confirmation phrase must be typed exactly (case and spaces forgiven)", () => {
  assert.equal(confirmMatches(DELETE_CONFIRM_PHRASE), true);
  assert.equal(confirmMatches(`  ${DELETE_CONFIRM_PHRASE.toUpperCase()} `), true);
  assert.equal(confirmMatches("delete"), false);
  assert.equal(confirmMatches(null), false);
});

test("R2 prefixes cover Identity photos, voice files, context uploads and every Video's thumbnails", () => {
  assert.deepEqual(accountR2Prefixes("u1", ["v1", "v2"]), [
    "identity/u1/",
    "voice/u1/",
    "context/u1/",
    "thumbs/tool-u1/",
    "thumbs/v1/",
    "thumbs/v2/",
  ]);
});

/** Kept after deletion with the user link set to null: cost records and payment records (tax and accounting records). */
const KEPT_ANONYMOUS = ["ai_spend_events"];

test("every column pointing at a user cascades; only spend and payment records are set null", async () => {
  const columns = await userLinkedColumns();
  assert.ok(columns.length >= 15, "audit found the user-linked tables");
  for (const { table, column, rule } of columns) {
    if (KEPT_ANONYMOUS.includes(table)) assert.equal(rule, "SET NULL", `${table}.${column}`);
    else assert.equal(rule, "CASCADE", `${table}.${column}`);
  }
  // A user_id column without a foreign key would survive deletion unnoticed.
  const loose = (await getDb().execute(sql`
    SELECT c.table_name AS "table", c.column_name AS "column"
    FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.column_name IN ('user_id', 'userId')
  `)) as unknown as Array<{ table: string; column: string }>;
  for (const { table, column } of loose) {
    assert.ok(
      columns.some((fk) => fk.table === table && fk.column === column),
      `${table}.${column} has no foreign key to user`,
    );
  }
});

test("revokeGoogleGrant posts the token to Google's revoke endpoint", async (t) => {
  const calls: Array<{ url: string; body: string; signal: AbortSignal | undefined }> = [];
  const ok = await revokeGoogleGrant("tok", async (url, init) => {
    calls.push({ url: String(url), body: String(init?.body), signal: init?.signal ?? undefined });
    return new Response("", { status: 200 });
  });
  assert.equal(ok, true);
  assert.equal(calls[0].url, "https://oauth2.googleapis.com/revoke");
  assert.equal(calls[0].body, "token=tok");
  assert.ok(calls[0].signal instanceof AbortSignal);
  assert.equal(await revokeGoogleGrant("tok", async () => new Response("", { status: 400 })), false);
  void t;
});

test("revokeGoogleGrant returns false on TimeoutError and does not throw", async () => {
  const ok = await revokeGoogleGrant("tok", async () => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  });
  assert.equal(ok, false);
});

test("deleteAccount removes every row of the creator, keeps others, revokes Google and clears R2", async () => {
  const db = getDb();
  const userA = fixtures.userA.id;
  const email = `${userA}@test.local`;
  await db.insert(schema.accounts).values({
    userId: userA,
    type: "oauth",
    provider: "google",
    providerAccountId: `acct-${userA}`,
    refresh_token: "refresh-a",
    access_token: "access-a",
  });
  await db.insert(schema.sessions).values({ sessionToken: `s-${userA}`, userId: userA, expires: new Date(Date.now() + 1e9) });
  await db.insert(schema.verificationTokens).values({ identifier: email, token: `t-${userA}`, expires: new Date() });
  await db.insert(schema.feedback).values({ userId: userA, kind: "bug", body: "hi" });
  await db.insert(schema.youtubeVideos).values({ channelId: fixtures.channelA.id, youtubeVideoId: "ytA", title: "t" });
  await db.insert(schema.aiSpendEvents).values([
    {
      userId: userA,
      pool: "usage",
      provider: "deepseek",
      model: "m",
      task: "script",
      tier: "auto",
      status: "ok",
      estimatedMicros: 10,
      period: "2026-10",
      day: "2026-10-01",
      note: "creator text",
    },
  ]);
  await db.insert(schema.feedback).values({ userId: fixtures.userB.id, kind: "bug", body: "b stays" });

  const revoked: string[] = [];
  const purged: string[][] = [];
  const result = await deleteAccount(userA, {
    revoke: async (token) => {
      revoked.push(token);
      return true;
    },
    purgeR2: async (prefixes) => {
      purged.push(prefixes);
    },
    enqueueR2: async () => assert.fail("no fallback when purge works"),
    r2Configured: () => true,
  });

  assert.deepEqual(revoked, ["refresh-a"]);
  assert.ok(purged[0].includes(`identity/${userA}/`));
  assert.ok(purged[0].includes(`thumbs/${fixtures.videoA.id}/`));
  assert.equal(result.r2, "deleted");
  assert.equal(result.googleRevoked, true);

  for (const { table, column } of await userLinkedColumns()) {
    if (KEPT_ANONYMOUS.includes(table)) continue;
    const rows = (await db.execute(
      sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} = ${userA}`,
    )) as unknown as Array<{ n: number }>;
    assert.equal(rows[0].n, 0, `${table}.${column} still has rows`);
  }
  assert.equal((await db.select().from(schema.channels).where(eq(schema.channels.id, fixtures.channelA.id))).length, 0);
  assert.equal((await db.select().from(schema.packages).where(eq(schema.packages.id, fixtures.packageA.id))).length, 0);
  assert.equal(
    (await db.select().from(schema.youtubeVideos).where(eq(schema.youtubeVideos.channelId, fixtures.channelA.id))).length,
    0,
  );
  assert.equal(
    (await db.select().from(schema.verificationTokens).where(eq(schema.verificationTokens.identifier, email))).length,
    0,
  );
  const anonymous = await db.select().from(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.task, "script"));
  assert.ok(anonymous.some((row) => row.userId === null && row.note === null && row.estimatedMicros === 10));
  assert.equal((await db.select().from(schema.users).where(eq(schema.users.id, fixtures.userB.id))).length, 1);
  assert.equal((await db.select().from(schema.feedback).where(eq(schema.feedback.userId, fixtures.userB.id))).length, 1);
});

test("deleteAccount queues R2 cleanup when the inline delete fails, and still deletes the account", async () => {
  const db = getDb();
  const [user] = await db.insert(schema.users).values({ email: `r2-${crypto.randomUUID()}@test.local` }).returning();
  const queued: string[][] = [];
  const result = await deleteAccount(user.id, {
    revoke: async () => true,
    purgeR2: async () => {
      throw new Error("R2 down");
    },
    enqueueR2: async (prefixes) => {
      queued.push(prefixes);
    },
    r2Configured: () => true,
  });
  assert.equal(result.r2, "queued");
  assert.equal(result.googleRevoked, false, "no Google account to revoke");
  assert.deepEqual(queued[0], accountR2Prefixes(user.id, []));
  assert.equal((await db.select().from(schema.users).where(eq(schema.users.id, user.id))).length, 0);
  await db.delete(schema.r2PurgeQueue).where(inArray(schema.r2PurgeQueue.prefix, accountR2Prefixes(user.id, [])));
});

test("R2 cleanup survives both the inline delete and the purge event failing", async () => {
  const db = getDb();
  const [user] = await db.insert(schema.users).values({ email: `r2b-${crypto.randomUUID()}@test.local` }).returning();
  const prefixes = accountR2Prefixes(user.id, []);
  const result = await deleteAccount(user.id, {
    revoke: async () => true,
    purgeR2: async () => {
      throw new Error("R2 down");
    },
    enqueueR2: async () => {
      throw new Error("Inngest down");
    },
    r2Configured: () => true,
  });
  assert.equal(result.r2, "queued");
  const q = schema.r2PurgeQueue;
  assert.equal((await db.select().from(q).where(inArray(q.prefix, prefixes))).length, prefixes.length);

  // The hourly sweep: one prefix still fails and stays queued; the rest are purged and removed.
  const out = await drainR2PurgeQueue(async (prefix) => {
    if (prefix === prefixes[0]) throw new Error("still down");
  }, prefixes);
  assert.deepEqual(out, { purged: prefixes.length - 1, failed: 1 });
  const left = await db.select().from(q).where(inArray(q.prefix, prefixes));
  assert.deepEqual(left.map((r) => [r.prefix, r.attempts]), [[prefixes[0], 1]]);
  await db.delete(q).where(inArray(q.prefix, prefixes));
});


