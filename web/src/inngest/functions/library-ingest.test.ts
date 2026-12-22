import assert from "node:assert/strict";
import test from "node:test";

test("library ingest skips live fetch when no Data API key is configured", async () => {
  const prev = process.env.YOUTUBE_DATA_API_KEY;
  delete process.env.YOUTUBE_DATA_API_KEY;
  try {
    const { libraryChannelIngest } = await import("@/inngest/functions/library-ingest");
    const handler = libraryChannelIngest["fn"] as (input: {
      event: { data: { userId: string; itemId: string } };
      step: { run: <T>(name: string, fn: () => Promise<T>) => Promise<T> };
    }) => Promise<{ skipped?: string; fetched?: boolean }>;
    const result = await handler({
      event: { data: { userId: "user", itemId: "item" } },
      step: { run: async (_name, fn) => fn() },
    });
    assert.equal(result.skipped, "no_youtube_data_api");
    assert.equal(result.fetched, false);
  } finally {
    if (prev === undefined) delete process.env.YOUTUBE_DATA_API_KEY;
    else process.env.YOUTUBE_DATA_API_KEY = prev;
  }
});
