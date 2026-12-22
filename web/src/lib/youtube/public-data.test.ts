import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

test("RL24 public Data API client never scrapes captions or timedtext", () => {
  const source = readFileSync(join(here, "public-data.ts"), "utf8");
  assert.doesNotMatch(source, /captions\.download|timedtext|innertube|transcript/i);
  assert.match(source, /youtube\/v3/);
  assert.match(source, /playlistItems/);
  assert.doesNotMatch(source, /search\.list|type=video/);
});

const originalFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = originalFetch; });

function stubFetch(handler: (url: string) => { status?: number; body: unknown }) {
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const { status = 200, body } = handler(url);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return calls;
}

test("RL31 channel snapshot keeps subscribers, video count, handle; hidden subs → null", async () => {
  const { fetchChannelsByIds } = await import("./public-data.ts");
  stubFetch(() => ({
    body: {
      items: [
        { id: "UCa", snippet: { title: "A", customUrl: "@alpha" }, contentDetails: { relatedPlaylists: { uploads: "UUa" } },
          statistics: { viewCount: "80123456789", subscriberCount: "11000000", videoCount: "961", hiddenSubscriberCount: false } },
        { id: "UCb", snippet: { title: "B" }, statistics: { viewCount: "10", hiddenSubscriberCount: true } },
      ],
    },
  }));
  const [a, b] = await fetchChannelsByIds(["UCa", "UCb"], "k");
  assert.equal(a.viewCount, 80123456789);
  assert.deepEqual(a.statisticsJson, { viewCount: "80123456789", subscriberCount: 11000000, videoCount: 961, hiddenSubscriberCount: false });
  assert.equal((a.snippetJson as { customUrl: string }).customUrl, "@alpha");
  assert.equal((b.statisticsJson as { subscriberCount: unknown }).subscriberCount, null);
});

test("RL31 403 quotaExceeded throws YoutubeQuotaError", async () => {
  const { fetchChannelsByIds, YoutubeQuotaError } = await import("./public-data.ts");
  stubFetch(() => ({ status: 403, body: { error: { errors: [{ reason: "quotaExceeded" }] } } }));
  await assert.rejects(fetchChannelsByIds(["UCa"], "k"), YoutubeQuotaError);
});

test("RL31 handles resolve one forHandle call each; missing handles are dropped", async () => {
  const { fetchChannelsByHandles } = await import("./public-data.ts");
  const calls = stubFetch((url) =>
    url.includes("forHandle=real") ? { body: { items: [{ id: "UCreal", snippet: { title: "Real" } }] } } : { body: { items: [] } },
  );
  const rows = await fetchChannelsByHandles(["@real", "ghost"], "k");
  assert.deepEqual(rows.map((r) => r.youtubeId), ["UCreal"]);
  assert.equal(calls.length, 2);
});

test("RL31 uploads can page twice for a first track", async () => {
  const { listPublicChannelUploads } = await import("./public-data.ts");
  stubFetch((url) => {
    if (url.includes("playlistItems") && !url.includes("pageToken")) {
      return { body: { items: [{ contentDetails: { videoId: "v1" } }], nextPageToken: "P2" } };
    }
    if (url.includes("playlistItems")) return { body: { items: [{ contentDetails: { videoId: "v2" } }] } };
    const ids = new URL(url).searchParams.get("id")!.split(",");
    return { body: { items: ids.map((id) => ({ id, snippet: { title: id, channelId: "UCa" }, statistics: { viewCount: "5" } })) } };
  });
  const page = await listPublicChannelUploads({ channelYoutubeId: "UCa", uploadsPlaylistId: "UUa", pages: 2 }, "k");
  assert.deepEqual(page?.videos.map((v) => v.youtubeId), ["v1", "v2"]);
});

test("uploads can page four times for a first track (200 videos)", async () => {
  const { listPublicChannelUploads } = await import("./public-data.ts");
  let playlistCalls = 0;
  stubFetch((url) => {
    if (url.includes("playlistItems")) {
      playlistCalls += 1;
      return { body: { items: [{ contentDetails: { videoId: `v${playlistCalls}` } }], nextPageToken: `P${playlistCalls + 1}` } };
    }
    const ids = new URL(url).searchParams.get("id")!.split(",");
    return { body: { items: ids.map((id) => ({ id, snippet: { title: id, channelId: "UCa" }, statistics: { viewCount: "5" } })) } };
  });
  const page = await listPublicChannelUploads({ channelYoutubeId: "UCa", uploadsPlaylistId: "UUa", pages: 4 }, "k");
  assert.equal(playlistCalls, 4);
  assert.deepEqual(page?.videos.map((v) => v.youtubeId), ["v1", "v2", "v3", "v4"]);
});

test("Data API fetch passes an AbortSignal timeout", async () => {
  const { fetchChannelsByIds } = await import("./public-data.ts");
  let signal: AbortSignal | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return new Response(JSON.stringify({ items: [] }));
  }) as typeof fetch;
  await fetchChannelsByIds(["UCa"], "k");
  assert.ok(signal instanceof AbortSignal);
});
