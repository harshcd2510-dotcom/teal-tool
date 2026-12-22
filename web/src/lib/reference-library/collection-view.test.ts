import assert from "node:assert/strict";
import test from "node:test";
import { angleSourceFor, buildCollectionView, compactCount, sortAndFilterVideos } from "./collection-view.ts";
import type { PublicYoutubeMetadata, ReferenceItemRecord } from "./types.ts";

const NOW = new Date("2026-09-29T00:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const pub = (id: string, over: Partial<PublicYoutubeMetadata> = {}): PublicYoutubeMetadata => ({
  youtubeId: id, kind: "video", title: id, description: null, thumbUrl: `https://i.ytimg.com/vi/${id}/hq.jpg`, channelTitle: "Chan",
  channelYoutubeId: "UC1", publishedAt: ago(30), durationS: 600, viewCount: 100, fetchedAt: NOW, expiresAt: ago(-10), fresh: true, ...over,
});
const channelItem: ReferenceItemRecord = {
  id: "item-ch", userId: "u", kind: "channel", url: "https://www.youtube.com/channel/UC1", youtubeId: "UC1", canonicalKey: "channel:UC1",
  title: null, notes: null, styleLabels: [], selected: false, collectionIds: ["c"], evidenceClass: "reference", createdAt: NOW, updatedAt: NOW,
};
const pinItem: ReferenceItemRecord = { ...channelItem, id: "item-pin", kind: "video", youtubeId: "hot", canonicalKey: "video:hot", url: "https://www.youtube.com/watch?v=hot" };
const baseline = [100, 200, 300, 400, 500, 600, 700, 800].map((views, i) => pub(`b${i}`, { viewCount: views }));

test("RL37 view builds readings, breakouts, channel stats and pin ids", () => {
  const hot = pub("hot", { viewCount: 9000, publishedAt: ago(10) });
  const view = buildCollectionView({
    items: [channelItem, pinItem],
    publicByYoutubeId: { UC1: pub("UC1", { kind: "channel", title: "Chess Chan", subscriberCount: 11_000_000, handle: "@chesschan", thumbUrl: "https://yt3/avatar" }) },
    discovered: [...baseline, hot],
    now: NOW,
  });
  assert.equal(view.channels[0]?.title, "Chess Chan");
  assert.equal(view.channels[0]?.handle, "@chesschan");
  assert.equal(view.channels[0]?.subscriberCount, 11_000_000);
  assert.equal(view.channels[0]?.usualLong, 500, "the 10-day-old breakout is part of the ≥7-day median");
  assert.equal(view.channels[0]?.breakoutCount, 1);
  assert.equal(view.breakouts[0]?.youtubeId, "hot");
  assert.equal(view.breakouts[0]?.reading?.label, "18× usual");
  assert.equal(view.breakouts[0]?.pinnedItemId, "item-pin");
  assert.equal(view.breakouts[0]?.channelThumbUrl, "https://yt3/avatar");
  assert.equal(view.videos.length, 9);
  assert.equal(view.breakoutsThisWeek, 0);
});

test("RL37 expired cache rows never appear", () => {
  const view = buildCollectionView({ items: [channelItem], publicByYoutubeId: {}, discovered: [pub("old", { fresh: false })], now: NOW });
  assert.equal(view.videos.length, 0);
});

test("RL37 sort and filter", () => {
  const view = buildCollectionView({ items: [channelItem], publicByYoutubeId: {}, discovered: [...baseline, pub("new", { publishedAt: ago(1), viewCount: 5, durationS: 50 })], now: NOW });
  assert.equal(sortAndFilterVideos(view.videos, "newest", { format: "all", days: null }, NOW)[0]?.youtubeId, "new");
  assert.equal(sortAndFilterVideos(view.videos, "views", { format: "all", days: null }, NOW)[0]?.youtubeId, "b7");
  assert.deepEqual(sortAndFilterVideos(view.videos, "newest", { format: "short", days: null }, NOW).map((v) => v.youtubeId), ["new"]);
  assert.deepEqual(sortAndFilterVideos(view.videos, "newest", { format: "all", days: 7 }, NOW).map((v) => v.youtubeId), ["new"]);
});

test("RL37 compact counts", () => {
  assert.equal(compactCount(11_000_000), "11M");
  assert.equal(compactCount(2_150_000), "2.2M");
  assert.equal(compactCount(263_000), "263K");
  assert.equal(compactCount(682), "682");
  assert.equal(compactCount(null), null);
});

test("RL36 angle source carries the breakout's reading, channel and length", () => {
  const hot = pub("hot", { viewCount: 9000, publishedAt: ago(10), title: "Hot one", channelTitle: "Chess Chan" });
  const view = buildCollectionView({ items: [channelItem], publicByYoutubeId: {}, discovered: [...baseline, hot], now: NOW });
  assert.deepEqual(angleSourceFor(view, "hot", "Desc"), {
    title: "Hot one", description: "Desc", channelTitle: "Chess Chan", readingLabel: "18× usual", durationS: 600,
  });
  assert.equal(angleSourceFor(view, "b0", null)?.readingLabel, null);
  assert.equal(angleSourceFor(view, "missing", null), null);
});

test("MINOR-6 Shorts-only channels get a Shorts usual instead of 'still learning'", () => {
  const shorts = [100, 200, 300, 400, 500, 600, 700, 800].map((views, i) => pub(`s${i}`, { viewCount: views, durationS: 40 }));
  const view = buildCollectionView({ items: [channelItem], publicByYoutubeId: {}, discovered: shorts, now: NOW });
  assert.equal(view.channels[0]?.usualLong, null);
  assert.equal(view.channels[0]?.usualShort, 450);
});
