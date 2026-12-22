import assert from "node:assert/strict";
import test from "node:test";
import { channelHasYouTube } from "./connection.ts";

test("channelHasYouTube is false for no channel and for a purged channel", () => {
  assert.equal(channelHasYouTube(null), false);
  assert.equal(channelHasYouTube(undefined), false);
  assert.equal(channelHasYouTube({ youtubeDataPurgedAt: new Date() }), false);
  assert.equal(channelHasYouTube({ youtubeDataPurgedAt: null }), true);
});
