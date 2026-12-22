import assert from "node:assert/strict";
import test from "node:test";
import type { EngineContext, PackageDraft, ThumbnailDraft } from "../engines/types.ts";
import { createRescuePackCore, type RescuePackDependencies } from "./rescue-pack-core.ts";

const input = {
  channelId: "channel",
  userId: "user",
  youtubeVideoId: "yt",
  tier: "instant" as const,
};

const contextSeed: Pick<EngineContext, "brain" | "identity" | "lessons" | "intelligence"> = {
  brain: { packaging: {}, content: {}, structure: {}, creator: {}, ready: false },
  identity: { refs: [] },
  lessons: [],
  intelligence: { channelId: null, memoryOn: false, claims: [], unknowns: [] },
};

const packages: PackageDraft[] = [
  { slot: "a", job: "browse", title: "A better package", why: "Clear payoff", recommended: true },
  { slot: "b", job: "search", title: "A search package", why: "Search intent", recommended: false },
  { slot: "c", job: "returning", title: "A returning package", why: "Creator context", recommended: false },
];

const thumbnails: ThumbnailDraft[] = [
  { slot: "a", promise: "Payoff", composition: "Graphic", textOnThumb: "PAYOFF", identity: "graphic_only", refKeys: [], genInstructions: "Spec", renderer: "deferred", renderStatus: "deferred" },
  { slot: "b", promise: "Search", composition: "Graphic", textOnThumb: "SEARCH", identity: "graphic_only", refKeys: [], genInstructions: "Spec", renderer: "deferred", renderStatus: "deferred" },
  { slot: "c", promise: "Context", composition: "Graphic", textOnThumb: "CONTEXT", identity: "graphic_only", refKeys: [], genInstructions: "Spec", renderer: "deferred", renderStatus: "deferred" },
];

type Fill = Parameters<RescuePackDependencies["repository"]["complete"]>[1];

/** In-memory stand-in for the Postgres repository: one Rescue row per source upload (the unique index). */
function memoryRepository(options: { existing?: string | null; source?: { title: string } | null } = {}) {
  const rows = new Map<string, { videoId: string; claimedAt: Date; fill: Fill | null }>();
  let seq = 0;
  const repo: RescuePackDependencies["repository"] & { rows: typeof rows; completed: Fill[] } = {
    rows,
    completed: [],
    findExisting: async () => (options.existing ? { id: options.existing } : null),
    findSource: async () => (options.source === undefined ? { title: "Published title" } : options.source),
    claim: async (value) => {
      const key = `${value.channelId}:${value.youtubeVideoId}`;
      const row = rows.get(key);
      if (row) return { status: "exists", videoId: row.videoId };
      seq += 1;
      const claimedAt = new Date();
      rows.set(key, { videoId: seq === 1 ? "new" : `new-${seq}`, claimedAt, fill: null });
      return { status: "claimed", videoId: rows.get(key)!.videoId, claimedAt };
    },
    complete: async (videoId, fill) => {
      for (const row of rows.values()) if (row.videoId === videoId) row.fill = fill;
      repo.completed.push(fill);
    },
    release: async (videoId) => {
      for (const [key, row] of rows) if (row.videoId === videoId && !row.fill) rows.delete(key);
    },
  };
  return repo;
}

function dependencies(overrides: Partial<RescuePackDependencies> = {}): RescuePackDependencies {
  return {
    repository: memoryRepository(),
    loadEngineContext: async () => contextSeed,
    packageEngine: async () => packages,
    thumbnailEngine: async () => thumbnails,
    ...overrides,
  };
}

test("existing Rescue is reused without calling engines", async () => {
  const calls: string[] = [];
  const repository = memoryRepository({ existing: "existing" });
  const result = await createRescuePackCore(input, dependencies({
    repository,
    loadEngineContext: async () => {
      calls.push("engines");
      return contextSeed;
    },
  }));

  assert.deepEqual(result, { videoId: "existing", reused: true });
  assert.deepEqual(calls, []);
  assert.equal(repository.rows.size, 0);
});

test("new Rescue has recommendation but no selection", async () => {
  const repository = memoryRepository();
  const result = await createRescuePackCore(input, dependencies({ repository }));
  const saved = repository.completed[0];

  assert.deepEqual(result, { videoId: "new", reused: false });
  assert.equal(repository.rows.get("channel:yt")?.videoId, "new");
  assert.equal(saved?.selectedPackageId, null);
  assert.equal(saved?.interventions.length, 2);
  assert.equal(saved?.interventions[0]?.stage, "recommended");
  assert.equal(saved?.interventions[1]?.stage, "published");
  assert.equal(saved?.interventions[0]?.actor, "system");
  assert.equal(saved?.packages.some((item) => item.chosen), false);
});

test("missing source does not insert a Rescue", async () => {
  const repository = memoryRepository({ source: null });
  const result = await createRescuePackCore(input, dependencies({ repository }));

  assert.equal(result, null);
  assert.equal(repository.rows.size, 0);
});

test("double-click Rescue: one Rescue row, one model call; the second click gets the same Video", async () => {
  const repository = memoryRepository();
  let modelCalls = 0;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const deps = dependencies({
    repository,
    packageEngine: async () => {
      modelCalls += 1;
      await gate;
      return packages;
    },
  });
  const first = createRescuePackCore(input, deps);
  const second = createRescuePackCore(input, deps);
  await new Promise((resolve) => setTimeout(resolve, 20));
  release();
  const [a, b] = await Promise.all([first, second]);

  assert.equal(modelCalls, 1);
  assert.equal(repository.rows.size, 1);
  assert.equal(a?.videoId, b?.videoId);
  assert.equal([a, b].filter((item) => item?.reused === false).length, 1);
});

test("a Rescue whose generation fails frees its claim so the next click retries", async () => {
  const repository = memoryRepository();
  await assert.rejects(
    createRescuePackCore(input, dependencies({
      repository,
      packageEngine: async () => {
        throw new Error("model down");
      },
    })),
  );
  assert.equal(repository.rows.size, 0, "failed claim must not stay stuck");

  const retry = await createRescuePackCore(input, dependencies({ repository }));
  assert.equal(retry?.reused, false);
  assert.equal(repository.completed.length, 1);
});

test("a Rescue whose save fails frees its claim so the next click retries", async () => {
  const repository = memoryRepository();
  const complete = repository.complete;
  let failSave = true;
  repository.complete = async (videoId, fill) => {
    if (failSave) throw new Error("db write failed");
    return complete(videoId, fill);
  };
  await assert.rejects(createRescuePackCore(input, dependencies({ repository })));
  assert.equal(repository.rows.size, 0, "failed save must not leave an empty claim");

  failSave = false;
  const retry = await createRescuePackCore(input, dependencies({ repository }));
  assert.equal(retry?.reused, false);
  assert.equal(repository.completed.length, 1);
});
