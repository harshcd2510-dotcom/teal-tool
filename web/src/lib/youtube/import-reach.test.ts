import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { getDb, schema } from "@/lib/db";
import { importReachForChannel } from "@/lib/youtube/import-reach";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const originalFetch = globalThis.fetch;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  await getDb().insert(schema.accounts).values({
    userId: fixtures.userA.id,
    type: "oauth",
    provider: "google",
    providerAccountId: `google-${fixtures.userA.id}`,
    access_token: "expired-access-token",
    refresh_token: "revoked-refresh-token",
    expires_at: Math.floor(Date.now() / 1000) - 60,
  });
});

after(async () => {
  globalThis.fetch = originalFetch;
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("importReachForChannel reports lost access when Google rejects the refresh token", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), {
        status: 400,
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;

  const result = await importReachForChannel({ userId: fixtures.userA.id, channelId: fixtures.channelA.id });
  assert.deepEqual(result, { status: "no_google_token" });
});
