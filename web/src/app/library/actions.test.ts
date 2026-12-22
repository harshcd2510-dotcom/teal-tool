import assert from "node:assert/strict";
import test, { before, mock } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";

const produced: Array<Record<string, unknown>> = [];
const saved: Array<Record<string, unknown>> = [];
const pitched: Array<{ source: Record<string, unknown>; context: Record<string, unknown> }> = [];
const noop = async () => undefined;
let failNextProduce = false;
const ingested: string[] = [];
const enqueued: string[] = [];
let failNextIngest = false;
let poolBlocked: string | null = null;
const bestHolds: Array<[string, string]> = [];
type Actions = typeof import("./actions.ts");
let actions: Actions;

before(async () => {
  process.env.DATABASE_URL ??= "postgres://teal:teal@localhost:5432/teal";
  mock.module("next/navigation", {
    namedExports: {
      redirect: (url: string) => {
        throw Object.assign(new Error(`NEXT_REDIRECT:${url}`), { digest: `NEXT_REDIRECT;${url}` });
      },
    },
  });
  mock.module("next/cache", { namedExports: { revalidatePath: () => undefined } });
  mock.module("@/auth", {
    namedExports: {
      auth: async () => {
        const { getMockSessionUser } = await import("@/test/mock-auth-state.ts");
        const user = getMockSessionUser();
        return user ? { user } : null;
      },
    },
  });
  mock.module("@/inngest/client", {
    namedExports: { inngest: { send: async (e: { data: { itemId: string } }) => { enqueued.push(e.data.itemId); } } },
  });
  mock.module("@/lib/db", { namedExports: { getDb: () => ({}), schema: {} } });
  mock.module("@/lib/metering/produce-gate", { namedExports: { produceBlockedMessage: async () => poolBlocked } });
  mock.module("@/lib/videos/create-cut", {
    namedExports: {
      resolveAutoTier: () => "instant",
      createCompleteCut: async (input: Record<string, unknown>) => {
        if (failNextProduce) {
          failNextProduce = false;
          throw new Error("engine down");
        }
        produced.push(input);
        return { videoId: "vid-1", reused: false };
      },
    },
  });
  const realBest = await import("@/lib/llm/best");
  mock.module("@/lib/llm/best", {
    namedExports: {
      ...realBest,
      bestOffer: async () => ({ price: 15, state: "ready" }),
      holdProduceBest: async (userId: string, videoId: string) => {
        bestHolds.push([userId, videoId]);
        return true;
      },
    },
  });
  mock.module("@/lib/videos/engine-context", { namedExports: { produceBestSize: async () => "produce" } });
  mock.module("@/lib/identity/note", { namedExports: { identityNote: async () => "- Niche: chess" } });
  mock.module("@/lib/identity/store", { namedExports: { getIdentitySettings: async () => ({ globalOn: true }) } });
  mock.module("@/lib/reference-library/load-collection", {
    namedExports: {
      loadCollectionView: async () => ({ collection: { id: "col-1", name: "Chess" }, view: {} }),
      channelMemoryNote: async () => "- Faces on thumbnails work for this channel",
      ownedChannelForUser: async () => ({ id: "own-1", youtubeChannelId: "UCown" }),
    },
  });
  mock.module("@/lib/reference-library/collection-view", {
    namedExports: {
      angleSourceFor: () => ({ title: "Hot one", description: "d", channelTitle: "Chan", readingLabel: "18× usual", durationS: 600 }),
    },
  });
  mock.module("@/lib/reference-library/angles", {
    namedExports: {
      anglesCompleter: () => async () => ({}),
      pitchAngles: async (source: Record<string, unknown>, context: Record<string, unknown>) => {
        pitched.push({ source, context });
        return [1, 2, 3].map((i) => ({ title: `T${i}`, hook: `H${i}` }));
      },
    },
  });
  mock.module("@/lib/reference-library", {
    namedExports: {
      saveReference: async (_db: unknown, _u: string, input: Record<string, unknown>) => {
        saved.push(input);
        return { id: "pin-1" };
      },
      getFreshPublicCache: async () => ({ description: "d" }),
      ingestTrackedChannel: async (_db: unknown, _u: string, itemId: string) => {
        if (failNextIngest) {
          failNextIngest = false;
          throw new Error("youtube down");
        }
        ingested.push(itemId);
        return { itemId, channelYoutubeId: "UC", cachedVideos: 100, fetched: true };
      },
      askLibraryCollection: noop, createCollection: noop, deleteCollection: noop,
      promoteLibraryThumbnailToIdentity: noop, removeFromCollection: noop,
      renameCollection: noop,
    },
  });
  actions = await import("./actions.ts");
});

function form(entries: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

test("RL36 angles get the breakout reading, Identity and channel Memory", async () => {
  setMockSessionUser({ id: "user-1" });
  const out = await actions.pitchAnglesAction({ collectionId: "col-1", youtubeId: "abcdefghijk" });
  assert.equal(out.angles?.length, 3);
  assert.equal(pitched[0]?.source.readingLabel, "18× usual");
  assert.equal(pitched[0]?.context.identity, "- Niche: chess");
  assert.equal(pitched[0]?.context.channelMemory, "- Faces on thumbnails work for this channel");
});

test("RL40 make my version pins the breakout, produces with the angle and the pin attached, then opens the Video", async () => {
  setMockSessionUser({ id: "user-1" });
  await assert.rejects(
    actions.makeMyVersionAction(form({ collectionId: "col-1", youtubeId: "abcdefghijk", title: "My take on selling a company", hook: "What $970M actually buys you" })),
    /NEXT_REDIRECT:\/videos\/vid-1/,
  );
  assert.equal(saved.at(-1)?.kind, "video");
  assert.equal(saved.at(-1)?.url, "https://www.youtube.com/watch?v=abcdefghijk");
  assert.equal(saved.at(-1)?.collectionId, "col-1");
  const p = produced.at(-1)!;
  assert.equal(p.topic, "My take on selling a company");
  assert.equal(p.notes, "What $970M actually buys you");
  assert.equal(p.sourceUrl, "https://www.youtube.com/watch?v=abcdefghijk");
  assert.equal(p.channelId, "own-1");
  assert.deepEqual(p.libraryAttach, { itemIds: ["pin-1"], collectionIds: [], aspects: {} });
  assert.equal(p.mode, "progressive");
});

test("Make my version offers Best · 15 with the angles", async () => {
  setMockSessionUser({ id: "user-1" });
  const out = await actions.pitchAnglesAction({ collectionId: "col-1", youtubeId: "abcdefghijk" });
  assert.deepEqual(out.best, { price: 15, state: "ready" });
});

test("Make my version with Best holds the credits against the new Video before its stages start", async () => {
  setMockSessionUser({ id: "user-1" });
  await assert.rejects(
    actions.makeMyVersionAction(form({ collectionId: "col-1", youtubeId: "abcdefghijk", title: "Angle", hook: "Hook", best: "1" })),
    /NEXT_REDIRECT:\/videos\/vid-1/,
  );
  const beforeSchedule = produced.at(-1)?.beforeSchedule as ((videoId: string) => Promise<void>) | undefined;
  assert.ok(beforeSchedule);
  await beforeSchedule("vid-1");
  assert.deepEqual(bestHolds.at(-1), ["user-1", "vid-1"]);
});

test("Make my version without Best holds nothing", async () => {
  setMockSessionUser({ id: "user-1" });
  await assert.rejects(
    actions.makeMyVersionAction(form({ collectionId: "col-1", youtubeId: "abcdefghijk", title: "Angle", hook: "Hook" })),
    /NEXT_REDIRECT:\/videos\/vid-1/,
  );
  assert.equal(produced.at(-1)?.beforeSchedule, undefined);
});

test("RL40 make my version rejects a malformed video id without producing", async () => {
  setMockSessionUser({ id: "user-1" });
  const before = produced.length;
  await assert.rejects(actions.makeMyVersionAction(form({ collectionId: "col-1", youtubeId: "../../etc", title: "x" })), /NEXT_REDIRECT:\/library\/col-1/);
  assert.equal(produced.length, before);
});

test("Make my version waits for the usage pool instead of producing", async () => {
  setMockSessionUser({ id: "user-1" });
  const before = produced.length;
  poolBlocked = "You've used today's usage. It resets at midnight UTC.";
  try {
    await assert.rejects(
      actions.makeMyVersionAction(form({ collectionId: "col-1", youtubeId: "abcdefghijk", title: "Angle", hook: "Hook" })),
      /NEXT_REDIRECT:\/\?desk=limit/,
    );
  } finally {
    poolBlocked = null;
  }
  assert.equal(produced.length, before);
});

test("RL40 signed-out search returns signed_out", async () => {
  setMockSessionUser(null);
  assert.deepEqual(await actions.searchChannelsAction("chess"), { status: "signed_out" });
});

test("FIX-I5 a failed Make my version returns to the collection instead of the error page", async () => {
  setMockSessionUser({ id: "user-1" });
  failNextProduce = true;
  await assert.rejects(
    actions.makeMyVersionAction(form({ collectionId: "col-1", youtubeId: "abcdefghijk", title: "Angle", hook: "Hook" })),
    /NEXT_REDIRECT:\/library\/col-1\?made=error/,
  );
});

test("LIVE-1 tracking a channel fetches its videos right away (no background worker needed)", async () => {
  setMockSessionUser({ id: "user-1" });
  const out = await actions.trackChannelByIdAction({ collectionId: "col-1", youtubeId: "UCaaaaaaaaaaaaaaaaaaaaaa" });
  assert.deepEqual(out, { ok: true, itemId: "pin-1" });
  assert.deepEqual(ingested.at(-1), "pin-1");
});

test("LIVE-1 if the immediate fetch fails, tracking still succeeds and the job is queued", async () => {
  setMockSessionUser({ id: "user-1" });
  failNextIngest = true;
  const before = enqueued.length;
  const out = await actions.trackChannelByIdAction({ collectionId: "col-1", youtubeId: "UCaaaaaaaaaaaaaaaaaaaaaa" });
  assert.deepEqual(out, { ok: true, itemId: "pin-1" });
  assert.equal(enqueued.length, before + 1);
});
