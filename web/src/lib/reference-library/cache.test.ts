import assert from "node:assert/strict";
import test from "node:test";
import {
  clampCacheExpiry,
  defaultCacheExpiry,
  isPublicCacheFresh,
  servePublicCache,
} from "./cache.ts";
import { YOUTUBE_PUBLIC_CACHE_MAX_TTL_MS } from "./types.ts";

const fetchedAt = new Date("2026-09-01T00:00:00.000Z");

test("RL9/RL11 clamp cache expiry to 30 days and refuse expired as live", () => {
  const thirtyOne = new Date(fetchedAt.getTime() + 31 * 24 * 60 * 60 * 1000);
  const clamped = clampCacheExpiry(fetchedAt, thirtyOne);
  assert.equal(clamped.getTime(), fetchedAt.getTime() + YOUTUBE_PUBLIC_CACHE_MAX_TTL_MS);
  assert.equal(defaultCacheExpiry(fetchedAt).getTime(), clamped.getTime());

  const fresh = {
    youtubeId: "RLVid000001",
    kind: "video" as const,
    title: "Public title",
    description: null,
    thumbUrl: null,
    channelTitle: null,
    channelYoutubeId: null,
    publishedAt: null,
    durationS: null,
    viewCount: null,
    fetchedAt,
    expiresAt: clamped,
  };
  assert.equal(isPublicCacheFresh(fresh, fetchedAt), true);
  assert.ok(servePublicCache(fresh, fetchedAt));
  const afterExpiry = new Date(clamped.getTime() + 1);
  assert.equal(isPublicCacheFresh(fresh, afterExpiry), false);
  assert.equal(servePublicCache(fresh, afterExpiry), null);
});
