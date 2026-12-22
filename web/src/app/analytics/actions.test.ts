import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import type { ReachImportResult } from "@/lib/youtube/import-reach";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let checkForReachFiles: (
  prev: { ok: boolean; message: string } | null,
  formData?: FormData,
) => Promise<{ ok: boolean; message: string }>;

const reachImportMock = {
  result: { status: "no_google_token" } as ReachImportResult,
  throwError: false,
};

function installNextMocks() {
  mock.module("next/cache", {
    namedExports: {
      revalidatePath: () => {},
    },
  });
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

  mock.module("@/lib/youtube/import-reach", {
    namedExports: {
      importReachForChannel: async () => {
        if (reachImportMock.throwError) throw new Error("upstream failure");
        return reachImportMock.result;
      },
    },
  });

  const actions = await import("@/app/analytics/actions");
  checkForReachFiles = actions.checkForReachFiles;
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("checkForReachFiles returns error without session", async () => {
  setMockSessionUser(null);
  const result = await checkForReachFiles(null);
  assert.equal(result.ok, false);
  assert.equal(result.message, "Sign in first.");
});

test("checkForReachFiles returns error when user has no channel", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const result = await checkForReachFiles(null);
  assert.equal(result.ok, false);
  assert.equal(result.message, "Connect YouTube in Settings first.");
});

test("checkForReachFiles maps no_google_token from importReachForChannel", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  reachImportMock.throwError = false;
  reachImportMock.result = { status: "no_google_token" };

  const result = await checkForReachFiles(null);
  assert.equal(result.ok, false);
  assert.match(result.message, /expired|Reconnect/i);
});

test("checkForReachFiles returns generic failure when import throws", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  reachImportMock.throwError = true;

  const result = await checkForReachFiles(null);
  assert.equal(result.ok, false);
  assert.match(result.message, /Couldn't check Reach files/i);
});
