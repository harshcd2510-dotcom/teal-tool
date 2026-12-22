import assert from "node:assert/strict";
import test, { mock } from "node:test";

// The ledger's database is down: recording must not break the YouTube call it counts.
mock.module("@/lib/db", {
  namedExports: {
    getDb: () => {
      throw new Error("database unavailable");
    },
    schema: {},
  },
});

test("ledger failure does not fail the API call", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json({ items: [{ id: "UCxxxxxxxxxxxxxxxxxxxxxx", snippet: { title: "A channel" } }] })) as typeof fetch;
  try {
    const { fetchChannelsByHandles } = await import("@/lib/youtube/public-data");
    const rows = await fetchChannelsByHandles(["somebody"], "test-key");
    assert.equal(rows.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
