import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  YoutubeApiError,
  downloadReportingCsv,
  getAccessToken,
  listMineChannel,
  refreshAccessToken,
  saveGoogleSignInTokens,
} from "@/lib/youtube/client";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let originalFetch: typeof fetch;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  originalFetch = globalThis.fetch;

  const db = getDb();
  await db.insert(schema.accounts).values({
    userId: fixtures.userA.id,
    type: "oauth",
    provider: "google",
    providerAccountId: `google-${fixtures.userA.id}`,
    access_token: "expired-access-token",
    refresh_token: "valid-refresh-token",
    expires_at: Math.floor(Date.now() / 1000) - 60,
  });
});

after(async () => {
  globalThis.fetch = originalFetch;
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("refreshAccessToken throws YoutubeApiError when Google rejects refresh", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) {
      return new Response("invalid_grant", { status: 400 });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  const db = getDb();
  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.userId, fixtures.userA.id))
    .limit(1);

  await assert.rejects(
    () => refreshAccessToken(account),
    (error: unknown) => {
      assert.ok(error instanceof YoutubeApiError);
      assert.equal(error.status, 400);
      assert.match(error.message, /Token refresh failed/);
      return true;
    },
  );
});

test("getAccessToken returns null when user has no google account", async () => {
  globalThis.fetch = originalFetch;
  const token = await getAccessToken(fixtures.userB.id);
  assert.equal(token, null);
});

test("getAccessToken returns null when the stored grant has no YouTube scope", async () => {
  globalThis.fetch = (async () => {
    throw new Error("must not call Google without a YouTube grant");
  }) as typeof fetch;
  const db = getDb();
  await db
    .update(schema.accounts)
    .set({ scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile" })
    .where(eq(schema.accounts.userId, fixtures.userA.id));
  try {
    assert.equal(await getAccessToken(fixtures.userA.id), null);
  } finally {
    await db.update(schema.accounts).set({ scope: null }).where(eq(schema.accounts.userId, fixtures.userA.id));
  }
});

test("getAccessToken refreshes expired token on success", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "fresh-access-token", expires_in: 3600 });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  const token = await getAccessToken(fixtures.userA.id);
  assert.equal(token, "fresh-access-token");

  const db = getDb();
  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.userId, fixtures.userA.id))
    .limit(1);
  assert.equal(account.access_token, "fresh-access-token");
});

test("saveGoogleSignInTokens replaces a revoked grant after Reconnect, keeping refresh when omitted", async () => {
  const providerAccountId = `google-${fixtures.userA.id}`;
  const db = getDb();
  await db
    .update(schema.accounts)
    .set({ access_token: "old-access", refresh_token: "revoked-refresh", expires_at: 1 })
    .where(eq(schema.accounts.providerAccountId, providerAccountId));

  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  await saveGoogleSignInTokens({
    provider: "google",
    providerAccountId,
    access_token: "reconnect-access",
    refresh_token: "reconnect-refresh",
    expires_at: expiresAt,
    scope: "openid email",
  });
  let [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.providerAccountId, providerAccountId))
    .limit(1);
  assert.equal(account.access_token, "reconnect-access");
  assert.equal(account.refresh_token, "reconnect-refresh");
  assert.equal(account.expires_at, expiresAt);

  await saveGoogleSignInTokens({ provider: "google", providerAccountId, access_token: "later-access" });
  [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.providerAccountId, providerAccountId))
    .limit(1);
  assert.equal(account.access_token, "later-access");
  assert.equal(account.refresh_token, "reconnect-refresh");
});

test("refreshAccessToken passes an AbortSignal timeout", async () => {
  let signal: AbortSignal | undefined;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) {
      signal = init?.signal ?? undefined;
      return Response.json({ access_token: "timed-access-token", expires_in: 3600 });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  const db = getDb();
  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.userId, fixtures.userA.id))
    .limit(1);

  await refreshAccessToken(account);
  assert.ok(signal instanceof AbortSignal);
});

test("refreshAccessToken lets a fetch timeout throw like any other network failure", async () => {
  globalThis.fetch = (async () => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }) as typeof fetch;

  const db = getDb();
  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.userId, fixtures.userA.id))
    .limit(1);

  await assert.rejects(
    () => refreshAccessToken(account),
    (error: unknown) => {
      assert.ok(error instanceof DOMException);
      assert.equal(error.name, "TimeoutError");
      assert.equal(error instanceof YoutubeApiError, false);
      return true;
    },
  );
});

test("googleFetch JSON calls pass an AbortSignal timeout", async () => {
  let signal: AbortSignal | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return Response.json({ items: [] });
  }) as typeof fetch;

  await listMineChannel("access-token");
  assert.ok(signal instanceof AbortSignal);
});

test("downloadReportingCsv passes an AbortSignal timeout", async () => {
  let signal: AbortSignal | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return new Response("date,views\n2026-01-01,1", { status: 200 });
  }) as typeof fetch;

  const csv = await downloadReportingCsv("access-token", "https://example.test/report.csv");
  assert.ok(signal instanceof AbortSignal);
  assert.match(csv, /date,views/);
});
