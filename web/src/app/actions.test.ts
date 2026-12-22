import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let ensureChannelIngest: () => Promise<void>;
let setLearnFromNonPublic: (formData: FormData) => Promise<void>;
let inngestSendCalls: unknown[] = [];

function installNextMocks() {
  mock.module("next/cache", {
    namedExports: {
      revalidatePath: () => {},
    },
  });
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
      signIn: async () => {},
      signOut: async () => {},
    },
  });

  mock.module("@/inngest/client", {
    namedExports: {
      inngest: {
        send: async (event: unknown) => {
          inngestSendCalls.push(event);
          if ((event as { name?: string }).name === "force-fail") {
            throw new Error("inngest unavailable");
          }
        },
      },
    },
  });

  const actions = await import("@/app/actions");
  ensureChannelIngest = actions.ensureChannelIngest;
  setLearnFromNonPublic = actions.setLearnFromNonPublic;
});

beforeEach(() => {
  setMockSessionUser(null);
  inngestSendCalls = [];
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("ensureChannelIngest no-ops without session", async () => {
  await ensureChannelIngest();
  assert.equal(inngestSendCalls.length, 0);
});

test("ensureChannelIngest no-ops when channel already exists", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  await ensureChannelIngest();
  assert.equal(inngestSendCalls.length, 0);
});

async function withGoogleAccount(userId: string, scope: string, run: () => Promise<void>) {
  const { getDb, schema } = await import("@/lib/db");
  const { eq } = await import("drizzle-orm");
  const db = getDb();
  await db.insert(schema.accounts).values({
    userId,
    type: "oauth",
    provider: "google",
    providerAccountId: `google-ingest-${userId}`,
    access_token: "test-access",
    scope,
  });
  try {
    await run();
  } finally {
    await db.delete(schema.accounts).where(eq(schema.accounts.userId, userId));
  }
}

test("ensureChannelIngest skips a creator who signed in without YouTube", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  await ensureChannelIngest();
  assert.equal(inngestSendCalls.length, 0, "no Google account");
  await withGoogleAccount(fixtures.userB.id, "openid https://www.googleapis.com/auth/userinfo.email", async () => {
    await ensureChannelIngest();
  });
  assert.equal(inngestSendCalls.length, 0, "Google account without YouTube");
});

test("ensureChannelIngest enqueues channel.connected when YouTube is connected but no channel yet", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  await withGoogleAccount(
    fixtures.userB.id,
    "openid https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly",
    async () => {
      await ensureChannelIngest();
    },
  );
  assert.equal(inngestSendCalls.length, 1);
  assert.deepEqual(inngestSendCalls[0], {
    name: "youtube/channel.connected",
    data: { userId: fixtures.userB.id },
  });
});

test("setLearnFromNonPublic redirects without session", async () => {
  await assert.rejects(
    () => setLearnFromNonPublic(form({ enabled: "true" })),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /redirect:\//);
      return true;
    },
  );
});

test("setLearnFromNonPublic no-ops when user has no channel", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  await setLearnFromNonPublic(form({ enabled: "true" }));
  assert.equal(inngestSendCalls.length, 0);
});
