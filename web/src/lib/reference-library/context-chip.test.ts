import assert from "node:assert/strict";
import test from "node:test";
import {
  buildContextPack,
  CONTEXT_CHANNEL_CAP,
  CONTEXT_VIDEO_CAP,
  parseContextSelection,
  parseRecentPicks,
  pushRecentPick,
  rankContextChannels,
} from "./context-chip.ts";
import { REFERENCE_EVIDENCE_CLASS, type PublicYoutubeMetadata, type ReferenceItemRecord } from "./types.ts";

const NOW = new Date("2026-10-07T12:00:00Z");
const DAY = 86_400_000;

function channelItem(i: number, collectionIds: string[]): ReferenceItemRecord {
  return {
    id: `item${i}`,
    userId: "u",
    kind: "channel",
    url: null,
    youtubeId: `UC${i}`,
    canonicalKey: `channel:UC${i}`,
    title: `Channel ${i}`,
    notes: null,
    styleLabels: [],
    selected: false,
    collectionIds,
    evidenceClass: REFERENCE_EVIDENCE_CLASS,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function pub(youtubeId: string, overrides: Partial<PublicYoutubeMetadata> = {}): PublicYoutubeMetadata {
  return {
    youtubeId,
    kind: "video",
    title: `Upload ${youtubeId}`,
    description: null,
    thumbUrl: null,
    channelTitle: null,
    channelYoutubeId: null,
    publishedAt: new Date(NOW.getTime() - 10 * DAY),
    durationS: 600,
    viewCount: 100,
    fetchedAt: NOW,
    expiresAt: new Date(NOW.getTime() + 10 * DAY),
    fresh: true,
    ...overrides,
  };
}

test("parse: dedupes and drops empty ids", () => {
  const form = new FormData();
  form.append("contextCollectionId", "c1");
  form.append("contextCollectionId", "c1");
  form.append("contextItemId", "");
  form.append("contextItemId", "i1");
  form.append("contextYoutubeId", "UC0000000000000000000001");
  form.append("contextYoutubeId", "not-a-channel");
  assert.deepEqual(parseContextSelection(form), {
    collectionIds: ["c1"],
    itemIds: ["i1"],
    youtubeChannelIds: ["UC0000000000000000000001"],
  });
});

test("recent picks: newest first, no repeats, at most 3", () => {
  let list = pushRecentPick([], { kind: "collection", id: "c1" });
  list = pushRecentPick(list, { kind: "channel", id: "i1" });
  list = pushRecentPick(list, { kind: "channel", id: "i2" });
  list = pushRecentPick(list, { kind: "collection", id: "c1" });
  list = pushRecentPick(list, { kind: "channel", id: "i3" });
  assert.deepEqual(list.map((row) => row.id), ["i3", "c1", "i2"]);
  assert.deepEqual(parseRecentPicks([{ kind: "x", id: "a" }, null, { kind: "channel", id: "ok" }]), [{ kind: "channel", id: "ok" }]);
});

test("rank: the prompt's topic wins, then recent breakouts", () => {
  const videos = [
    ...Array.from({ length: 10 }, (_, i) => pub(`a${i}`, { channelYoutubeId: "UCa", title: `Cooking pasta ${i}` })),
    ...Array.from({ length: 10 }, (_, i) => pub(`b${i}`, { channelYoutubeId: "UCb", title: `Chess opening ${i}` })),
    ...Array.from({ length: 9 }, (_, i) => pub(`c${i}`, { channelYoutubeId: "UCc", title: `Gardening ${i}` })),
    pub("cbig", { channelYoutubeId: "UCc", title: "Gardening hack", viewCount: 5000, publishedAt: new Date(NOW.getTime() - 20 * DAY) }),
  ];
  const ids = ["UCa", "UCb", "UCc", "UCd", "UCe", "UCf", "UCg"];
  const out = rankContextChannels({ query: "a chess opening trap", channelYoutubeIds: ids, videos, now: NOW });
  assert.equal(out.length, CONTEXT_CHANNEL_CAP);
  assert.equal(out[0], "UCb");
  assert.equal(out[1], "UCc");
});

test("pack: a 200-channel collection comes out as 5 channels and at most 12 videos", () => {
  const items = Array.from({ length: 200 }, (_, i) => channelItem(i, ["big"]));
  const videos = items.flatMap((item) =>
    Array.from({ length: 10 }, (_, j) => pub(`${item.youtubeId}v${j}`, { channelYoutubeId: item.youtubeId, title: `Chess idea ${j}` })),
  );
  const publicByYoutubeId = Object.fromEntries(
    items.map((item) => [item.youtubeId!, pub(item.youtubeId!, { kind: "channel", title: item.title })]),
  );
  const pack = buildContextPack({
    query: "chess",
    selection: { collectionIds: ["big"], itemIds: [] },
    items,
    publicByYoutubeId,
    videos,
    myChannelsCollectionId: null,
    now: NOW,
  });
  assert.equal(pack.channels.length, CONTEXT_CHANNEL_CAP);
  assert.ok(pack.hits.length <= CONTEXT_VIDEO_CAP);
  assert.ok(pack.hits.length > 0);
  assert.equal(pack.claims.filter((claim) => claim.id.startsWith("context-channel:")).length, CONTEXT_CHANNEL_CAP);
  for (const claim of pack.claims) assert.equal(claim.scope, "reference");
  assert.match(pack.brief, /5 channels/);
});

test("pack: own channels are marked, and a prompt with no matching words still gets videos", () => {
  const items = [channelItem(1, ["mine"]), channelItem(2, ["chess"])];
  const videos = [pub("x1", { channelYoutubeId: "UC1" }), pub("x2", { channelYoutubeId: "UC2" })];
  const pack = buildContextPack({
    query: "zzzz unmatched",
    selection: { collectionIds: ["mine", "chess"], itemIds: [] },
    items,
    publicByYoutubeId: {},
    videos,
    myChannelsCollectionId: "mine",
    now: NOW,
  });
  assert.deepEqual(pack.channels.map((c) => c.own), [true, false]);
  assert.ok(pack.hits.length > 0);
  assert.match(pack.brief, /the creator's own channel/);
});

test("pack: nothing picked means nothing added", () => {
  const pack = buildContextPack({
    query: "x",
    selection: { collectionIds: [], itemIds: [] },
    items: [channelItem(1, ["c"])],
    publicByYoutubeId: {},
    videos: [],
    myChannelsCollectionId: null,
  });
  assert.equal(pack.brief, "");
  assert.equal(pack.claims.length, 0);
});
