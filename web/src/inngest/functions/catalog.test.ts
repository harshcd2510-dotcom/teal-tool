import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { SEARCH_SUPPLEMENT_MAX_PAGES } from "@/lib/youtube/catalog";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let catalogSync: (typeof import("@/inngest/functions/catalog"))["catalogSync"];
let channelConnected: (typeof import("@/inngest/functions/catalog"))["channelConnected"];
let catalogRefreshDaily: (typeof import("@/inngest/functions/catalog"))["catalogRefreshDaily"];
let YoutubeApiErrorClass: (typeof import("@/lib/youtube/client"))["YoutubeApiError"];
let analyticsRetention: (typeof import("@/inngest/functions/jobs"))["analyticsRetention"];
let videoMatchPublished: (typeof import("@/inngest/functions/jobs"))["videoMatchPublished"];

type SearchMode = "empty" | "throw" | "paginate";

const youtubeMock = {
  accessToken: null as string | null,
  accessError: null as Error | null,
  playlistError: null as Error | null,
  listMineChannelResult: null as { id: string; snippet?: { title?: string } } | null,
  playlistPage: {
    items: [] as Array<{ contentDetails?: { videoId?: string } }>,
    pageInfo: { totalResults: 0 },
    nextPageToken: undefined as string | undefined,
  },
  searchMode: "empty" as SearchMode,
  searchCalls: 0,
  queryRetentionThrows: false,
  linkPublishedCalled: false,
};

const mockStep = {
  run: async <T>(_name: string, fn: () => Promise<T>) => fn(),
  sendEvent: async () => {},
};

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());

  const db = getDb();
  await db
    .update(schema.channels)
    .set({ uploadsPlaylistId: "UU-test-uploads-playlist" })
    .where(eq(schema.channels.id, fixtures.channelA.id));

  const realClient = await import("@/lib/youtube/client");
  YoutubeApiErrorClass = realClient.YoutubeApiError;

  mock.module("@/lib/youtube/client", {
    namedExports: {
      ...realClient,
      getAccessToken: async () => {
        if (youtubeMock.accessError) throw youtubeMock.accessError;
        return youtubeMock.accessToken;
      },
      listMineChannel: async () => youtubeMock.listMineChannelResult,
      listPlaylistItems: async () => {
        if (youtubeMock.playlistError) throw youtubeMock.playlistError;
        return youtubeMock.playlistPage;
      },
      listMineVideosSearch: async () => {
        if (youtubeMock.searchMode === "throw") {
          throw new Error("quotaExceeded");
        }
        if (youtubeMock.searchMode === "paginate") {
          youtubeMock.searchCalls += 1;
          return {
            items: [{ id: { videoId: `search-video-${youtubeMock.searchCalls}` } }],
            nextPageToken: `page-${youtubeMock.searchCalls}`,
            pageInfo: { totalResults: 100 },
          };
        }
        return { items: [], pageInfo: { totalResults: 0 } };
      },
      listVideos: async (_token: string, ids: string[]) => ({
        items: ids.map((id) => ({
          id,
          snippet: { title: `Video ${id}`, publishedAt: "2026-01-01T00:00:00Z" },
          contentDetails: { duration: "PT5M" },
          status: { privacyStatus: "public" },
        })),
      }),
      queryRetention: async () => {
        if (youtubeMock.queryRetentionThrows) throw new Error("analytics API unavailable");
        return { rows: [] };
      },
    },
  });

  mock.module("@/lib/youtube/hold-ingest", {
    namedExports: {
      refreshChannelHold: async () => ({ updated: 0 }),
    },
  });

  mock.module("@/lib/videos/match-published", {
    namedExports: {
      linkPublishedVideo: async (videoId: string, youtubeVideoId: string) => {
        youtubeMock.linkPublishedCalled = true;
        assert.equal(videoId, fixtures.videoA.id);
        assert.equal(youtubeVideoId, "yt-published-123");
        const dbLink = getDb();
        await dbLink
          .update(schema.videos)
          .set({ youtubeVideoId })
          .where(eq(schema.videos.id, videoId));
      },
    },
  });

  const catalogModule = await import("@/inngest/functions/catalog");
  catalogSync = catalogModule.catalogSync;
  channelConnected = catalogModule.channelConnected;
  catalogRefreshDaily = catalogModule.catalogRefreshDaily;

  await db.insert(schema.youtubeVideos).values({
    channelId: fixtures.channelA.id,
    youtubeVideoId: "retention-fail-video",
    title: "Retention target",
    catalogKind: "regular",
    visibility: "public",
  });

  const jobsModule = await import("@/inngest/functions/jobs");
  analyticsRetention = jobsModule.analyticsRetention;
  videoMatchPublished = jobsModule.videoMatchPublished;
});

beforeEach(() => {
  youtubeMock.accessToken = null;
  youtubeMock.accessError = null;
  youtubeMock.playlistError = null;
  youtubeMock.listMineChannelResult = null;
  youtubeMock.playlistPage = { items: [], pageInfo: { totalResults: 0 }, nextPageToken: undefined };
  youtubeMock.searchMode = "empty";
  youtubeMock.searchCalls = 0;
  youtubeMock.queryRetentionThrows = false;
  youtubeMock.linkPublishedCalled = false;
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("catalogSync skips when access token is missing", async () => {
  youtubeMock.accessToken = null;

  const handler = catalogSync["fn"] as (input: {
    event: { data: { userId: string; channelId: string } };
    step: typeof mockStep;
  }) => Promise<{ skipped?: string }>;

  const result = await handler({
    event: { data: { userId: fixtures.userA.id, channelId: fixtures.channelA.id } },
    step: mockStep,
  });
  assert.equal(result.skipped, "no_google_token");
});

test("catalogSync skips when uploads playlist is missing", async () => {
  youtubeMock.accessToken = "token";

  const handler = catalogSync["fn"] as (input: {
    event: { data: { userId: string; channelId: string } };
    step: typeof mockStep;
  }) => Promise<{ skipped?: string }>;

  const result = await handler({
    event: { data: { userId: fixtures.userB.id, channelId: "missing-channel-id" } },
    step: mockStep,
  });
  assert.equal(result.skipped, "no_uploads_playlist");
});

test("catalogSync sets searchFailed and skips prune when search supplement throws", async () => {
  const playlistVideoId = "playlist-video-1";
  const staleVideoId = "stale-catalog-video";

  youtubeMock.accessToken = "token";
  youtubeMock.playlistPage = {
    items: [{ contentDetails: { videoId: playlistVideoId } }],
    pageInfo: { totalResults: 1 },
    nextPageToken: undefined,
  };
  youtubeMock.searchMode = "throw";

  const db = getDb();
  await db.insert(schema.youtubeVideos).values({
    channelId: fixtures.channelA.id,
    youtubeVideoId: staleVideoId,
    title: "Stale row",
    catalogKind: "regular",
    visibility: "public",
  });

  const handler = catalogSync["fn"] as (input: {
    event: { data: { userId: string; channelId: string } };
    step: typeof mockStep;
  }) => Promise<{
    searchFailed: boolean;
    searchCapped: boolean;
    removed: number;
    collected: number;
  }>;

  const result = await handler({
    event: { data: { userId: fixtures.userA.id, channelId: fixtures.channelA.id } },
    step: mockStep,
  });

  assert.equal(result.searchFailed, true);
  assert.equal(result.searchCapped, false);
  assert.equal(result.removed, 0);
  assert.ok(result.collected >= 1);

  const [stale] = await db
    .select()
    .from(schema.youtubeVideos)
    .where(eq(schema.youtubeVideos.youtubeVideoId, staleVideoId))
    .limit(1);
  assert.ok(stale, "stale catalog row must remain when search supplement fails");
});

test("catalogSync sets searchCapped and skips prune when search pages hit cap", async () => {
  youtubeMock.accessToken = "token";
  youtubeMock.playlistPage = {
    items: [{ contentDetails: { videoId: "playlist-only-video" } }],
    pageInfo: { totalResults: 1 },
    nextPageToken: undefined,
  };
  youtubeMock.searchMode = "paginate";

  const handler = catalogSync["fn"] as (input: {
    event: { data: { userId: string; channelId: string } };
    step: typeof mockStep;
  }) => Promise<{
    searchFailed: boolean;
    searchCapped: boolean;
    searchPages: number;
    removed: number;
  }>;

  const result = await handler({
    event: { data: { userId: fixtures.userA.id, channelId: fixtures.channelA.id } },
    step: mockStep,
  });

  assert.equal(result.searchFailed, false);
  assert.equal(result.searchCapped, true);
  assert.equal(result.searchPages, SEARCH_SUPPLEMENT_MAX_PAGES);
  assert.equal(result.removed, 0);
});

test("channelConnected skips when access token is missing", async () => {
  youtubeMock.accessToken = null;

  const handler = channelConnected["fn"] as (input: {
    event: { data: { userId: string } };
    step: typeof mockStep;
  }) => Promise<{ skipped?: string }>;

  const result = await handler({
    event: { data: { userId: fixtures.userB.id } },
    step: mockStep,
  });
  assert.equal(result.skipped, "no_google_token");
});

test("channelConnected skips when YouTube returns no channel", async () => {
  youtubeMock.accessToken = "token";
  youtubeMock.listMineChannelResult = null;

  const handler = channelConnected["fn"] as (input: {
    event: { data: { userId: string } };
    step: typeof mockStep;
  }) => Promise<{ skipped?: string }>;

  const result = await handler({
    event: { data: { userId: fixtures.userA.id } },
    step: mockStep,
  });
  assert.equal(result.skipped, "no_channel");
});

test("analyticsRetention continues when queryRetention throws for a video", async () => {
  youtubeMock.accessToken = "token";
  youtubeMock.queryRetentionThrows = true;

  const handler = analyticsRetention["fn"] as (input: {
    event: { data: { userId: string; channelId: string } };
    step: {
      run: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
      sendEvent: (name: string, events: unknown) => Promise<void>;
    };
  }) => Promise<{ retentionVideosUpdated: number }>;

  let sent = false;
  const result = await handler({
    event: { data: { userId: fixtures.userA.id, channelId: fixtures.channelA.id } },
    step: {
      run: async (_name, fn) => fn(),
      sendEvent: async () => {
        sent = true;
      },
    },
  });

  assert.equal(result.retentionVideosUpdated, 0);
  assert.equal(sent, true);
});

test("videoMatchPublished links published video via step.run", async () => {
  const handler = videoMatchPublished["fn"] as (input: {
    event: { data: { videoId: string; youtubeVideoId: string } };
    step: {
      run: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
    };
  }) => Promise<{ videoId: string; youtubeVideoId: string }>;

  const result = await handler({
    event: { data: { videoId: fixtures.videoA.id, youtubeVideoId: "yt-published-123" } },
    step: {
      run: async (_name, fn) => fn(),
    },
  });

  assert.equal(youtubeMock.linkPublishedCalled, true);
  assert.equal(result.videoId, fixtures.videoA.id);
  assert.equal(result.youtubeVideoId, "yt-published-123");
});

test("channelConnected drops the previous YouTube channel's facts and reporting jobs on a channel switch", async () => {
  const db = getDb();
  await db
    .update(schema.channels)
    .set({ reportingJobBasicId: "old-basic-job", reportingJobCombinedId: "old-combined-job", reachReadyAt: new Date() })
    .where(eq(schema.channels.id, fixtures.channelA.id));
  await db.insert(schema.reachDaily).values({
    channelId: fixtures.channelA.id,
    youtubeVideoId: "old-channel-video",
    date: "2026-09-01",
    impressions: 5000,
    impressionsCtr: 0.05,
    trafficSourceType: "3",
  });
  await db.insert(schema.retentionPoints).values({
    channelId: fixtures.channelA.id,
    youtubeVideoId: "old-channel-video",
    elapsedRatio: 0.5,
    audienceWatchRatio: 0.4,
  });

  youtubeMock.accessToken = "token";
  youtubeMock.listMineChannelResult = {
    id: `switched-yt-channel-${crypto.randomUUID()}`,
    snippet: { title: "Second channel" },
  };

  const handler = channelConnected["fn"] as (input: {
    event: { data: { userId: string } };
    step: typeof mockStep;
  }) => Promise<{ channelId?: string }>;
  const result = await handler({ event: { data: { userId: fixtures.userA.id } }, step: mockStep });
  assert.equal(result.channelId, fixtures.channelA.id);

  const reach = await db
    .select()
    .from(schema.reachDaily)
    .where(eq(schema.reachDaily.channelId, fixtures.channelA.id));
  assert.equal(reach.length, 0, "old channel reach must not count toward the new channel");
  const retention = await db
    .select()
    .from(schema.retentionPoints)
    .where(eq(schema.retentionPoints.channelId, fixtures.channelA.id));
  assert.equal(retention.length, 0);
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.id, fixtures.channelA.id))
    .limit(1);
  assert.equal(channel.reportingJobCombinedId, null, "old reporting job belongs to the previous channel");
  assert.equal(channel.reportingJobBasicId, null);
  assert.equal(channel.reachReadyAt, null);
});

/** An earlier test switches channelA to a channel without uploads; reconnect it. */
async function connectChannelA() {
  await getDb()
    .update(schema.channels)
    .set({ uploadsPlaylistId: "UU-test-uploads-playlist" })
    .where(eq(schema.channels.id, fixtures.channelA.id));
}

type SyncHandler = (input: {
  event: { data: { userId: string; channelId: string } };
  step: typeof mockStep;
}) => Promise<{ skipped?: string; collected?: number }>;

test("catalogRefreshDaily fans out one catalog.sync per connected channel, once per day", async () => {
  await connectChannelA();
  const handler = catalogRefreshDaily["fn"] as (input: {
    step: {
      run: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
      sendEvent: (name: string, events: unknown) => Promise<void>;
    };
  }) => Promise<{ sent: number }>;
  const sent: Array<{ name: string; id?: string; data: { userId: string; channelId: string } }> = [];
  const result = await handler({
    step: {
      run: async (_name, fn) => fn(),
      sendEvent: async (_name, events) => {
        sent.push(...(events as typeof sent));
      },
    },
  });
  // channelA has an uploads playlist (connected); the shared DB may hold other channels too.
  const mine = sent.filter((event) => event.data.channelId === fixtures.channelA.id);
  const syncs = mine.filter((event) => event.name === "youtube/catalog.sync");
  assert.equal(syncs.length, 1);
  assert.equal(syncs[0]?.data.userId, fixtures.userA.id);
  assert.match(syncs[0]?.id ?? "", new RegExp(`^catalog-daily-${fixtures.channelA.id}-\\d{4}-\\d{2}-\\d{2}$`));
  assert.ok(result.sent >= 1);
  assert.ok(!JSON.stringify(sent).includes("token"), "no tokens in fan-out events");
});

test("the daily catalog refresh is registered with Inngest", async () => {
  const { functions } = await import("@/inngest/functions/index");
  assert.ok(functions.includes(catalogRefreshDaily as never));
});

test("catalogSync skips quietly when Google access is lost (no retry loop)", async () => {
  youtubeMock.accessError = new YoutubeApiErrorClass("Token refresh failed", 400, '{"error":"invalid_grant"}');
  const handler = catalogSync["fn"] as SyncHandler;
  const result = await handler({
    event: { data: { userId: fixtures.userA.id, channelId: fixtures.channelA.id } },
    step: mockStep,
  });
  assert.equal(result.skipped, "google_access_lost");
});

test("catalogSync skips quietly when YouTube refuses a revoked but unexpired token", async () => {
  await connectChannelA();
  youtubeMock.accessToken = "token";
  youtubeMock.playlistError = new YoutubeApiErrorClass("YouTube API 401", 401, "unauthorized");
  const handler = catalogSync["fn"] as SyncHandler;
  const result = await handler({
    event: { data: { userId: fixtures.userA.id, channelId: fixtures.channelA.id } },
    step: mockStep,
  });
  assert.equal(result.skipped, "google_access_lost");
});

test("catalogSync never stores the access token as step output", async () => {
  await connectChannelA();
  youtubeMock.accessToken = "ya29.secret-access-token";
  youtubeMock.playlistPage = {
    items: [{ contentDetails: { videoId: "token-check-video" } }],
    pageInfo: { totalResults: 1 },
    nextPageToken: undefined,
  };
  const outputs: unknown[] = [];
  const handler = catalogSync["fn"] as SyncHandler;
  const result = await handler({
    event: { data: { userId: fixtures.userA.id, channelId: fixtures.channelA.id } },
    step: {
      run: async <T>(_name: string, fn: () => Promise<T>) => {
        const out = await fn();
        outputs.push(out);
        return out;
      },
      sendEvent: async () => {},
    },
  });
  assert.ok((result.collected ?? 0) >= 1);
  assert.ok(!JSON.stringify(outputs).includes("ya29.secret-access-token"));
});
