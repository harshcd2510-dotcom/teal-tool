import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { captionsPull } from "@/inngest/functions/jobs";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  await cleanup();
});

test("captionsPull always skips until youtube.force-ssl scope ships", async () => {
  const handler = captionsPull["fn"] as (input: {
    event: { data: { channelId: string } };
  }) => Promise<{ channelId: string; skipped: string }>;

  const result = await handler({
    event: { data: { channelId: "channel-test-1" } },
  });

  assert.equal(result.channelId, "channel-test-1");
  assert.equal(result.skipped, "needs youtube.force-ssl");
});

test("reportingEnsureJobs skip path when access token is missing", async () => {
  const { reportingEnsureJobs } = await import("@/inngest/functions/jobs");
  const handler = reportingEnsureJobs["fn"] as (input: {
    event: { data: { userId: string; channelId: string } };
    step: {
      run: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
      sendEvent: (name: string, events: unknown) => Promise<void>;
    };
  }) => Promise<{ skipped?: string }>;

  const result = await handler({
    event: { data: { userId: fixtures.userA.id, channelId: fixtures.channelA.id } },
    step: {
      run: async (_name, fn) => fn(),
      sendEvent: async () => {},
    },
  });

  assert.equal(result.skipped, "no_google_token");
});

test("analyticsRetention skip path when access token is missing", async () => {
  const { analyticsRetention } = await import("@/inngest/functions/jobs");
  const handler = analyticsRetention["fn"] as (input: {
    event: { data: { userId: string; channelId: string } };
    step: {
      run: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
      sendEvent: (name: string, events: unknown) => Promise<void>;
    };
  }) => Promise<{ skipped?: string }>;

  const result = await handler({
    event: { data: { userId: fixtures.userA.id, channelId: fixtures.channelA.id } },
    step: {
      run: async (_name, fn) => fn(),
      sendEvent: async () => {},
    },
  });

  assert.equal(result.skipped, "no_google_token");
});

test("reportingImportReachDaily sends no events when no channels have reporting jobs", async () => {
  const { reportingImportReachDaily } = await import("@/inngest/functions/jobs");
  const handler = reportingImportReachDaily["fn"] as (input: {
    step: {
      run: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
      sendEvent: (name: string, events: unknown) => Promise<void>;
    };
  }) => Promise<{ sent: number }>;

  let eventsSent = 0;
  const result = await handler({
    step: {
      run: async (name, fn) => {
        if (name === "channels-with-jobs") return [] as Awaited<ReturnType<typeof fn>>;
        return fn();
      },
      sendEvent: async () => {
        eventsSent += 1;
      },
    },
  });

  assert.equal(result.sent, 0);
  assert.equal(eventsSent, 0);
});
