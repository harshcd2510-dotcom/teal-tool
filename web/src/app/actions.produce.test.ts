import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { ProduceFailedError } from "@/lib/videos/produce-failure-recovery";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let makeCut: (formData: FormData) => Promise<void>;

const deletedBatches: unknown[][] = [];
let createCutImpl: () => Promise<{ videoId: string; reused?: true }>;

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
      inngest: { send: async () => {} },
    },
  });

  mock.module("@/lib/videos/create-cut", {
    namedExports: {
      resolveAutoTier: () => "instant" as const,
      createCompleteCut: async () => createCutImpl(),
    },
  });

  mock.module("@/lib/videos/context-files", {
    namedExports: {
      collectContextFiles: () => [],
      ingestContextFiles: async () => ({
        attachments: [
          {
            kind: "text",
            filename: "brief.txt",
            contentType: "text/plain",
            sizeBytes: 4,
            r2Key: "context/u/batch/brief.txt-1",
            textExcerpt: "hi",
            stored: true,
          },
        ],
        voiceIngests: [],
      }),
      deleteContextUploads: async (attachments: unknown[]) => {
        deletedBatches.push(attachments);
      },
    },
  });

  const actions = await import("@/app/actions");
  makeCut = actions.makeCut;
});

beforeEach(() => {
  setMockSessionUser({ id: fixtures.userA.id });
  deletedBatches.length = 0;
  createCutImpl = async () => ({ videoId: fixtures.videoA.id });
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("reused Produce discards the unused second upload batch", async () => {
  createCutImpl = async () => ({ videoId: fixtures.videoA.id, reused: true });
  await assert.rejects(
    () => makeCut(form({ topic: "Same topic again" })),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(`redirect:/videos/${fixtures.videoA.id}`));
      return true;
    },
  );
  assert.equal(deletedBatches.length, 1);
});

test("Produce failure after a project exists keeps the project and its uploads", async () => {
  createCutImpl = async () => {
    throw new ProduceFailedError("created-video-9", "Produce failed at script: boom");
  };
  await assert.rejects(
    () => makeCut(form({ topic: "Keep this project" })),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /redirect:\/videos\/created-video-9/);
      return true;
    },
  );
  assert.equal(deletedBatches.length, 0);
});

test("Produce failure with no project discards unused uploads", async () => {
  createCutImpl = async () => {
    throw new Error("insert failed");
  };
  await assert.rejects(
    () => makeCut(form({ topic: "Never created" })),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /redirect:\/\?desk=error/);
      return true;
    },
  );
  assert.equal(deletedBatches.length, 1);
});
