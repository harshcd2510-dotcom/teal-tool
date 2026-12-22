import assert from "node:assert/strict";
import test from "node:test";
import { OwnedReferenceBoundaryError } from "./errors.ts";
import {
  expandAttachSelection,
  formatLibraryAskAnswer,
  getCollectionVideosEvidence,
  refuseLibraryPromptDump,
  searchCollectionEvidence,
} from "./retrieve.ts";
import { LIBRARY_ATTACH_CAP, LIBRARY_PERSISTENCE_CAP, LIBRARY_RETRIEVE_CAP, type PublicYoutubeMetadata, type ReferenceItemRecord } from "./types.ts";

function item(partial: Partial<ReferenceItemRecord>): ReferenceItemRecord {
  return {
    id: "item-1",
    userId: "user-a",
    kind: "channel",
    url: "https://www.youtube.com/channel/UCRLTEST0000000000000001",
    youtubeId: "UCRLTEST0000000000000001",
    canonicalKey: "channel:UCRLTEST0000000000000001",
    title: "External channel",
    notes: null,
    styleLabels: [],
    selected: false,
    collectionIds: ["col-1"],
    evidenceClass: "reference",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...partial,
  };
}

function pub(partial: Partial<PublicYoutubeMetadata> & { youtubeId: string }): PublicYoutubeMetadata {
  return {
    kind: "video",
    title: "Untitled",
    description: null,
    thumbUrl: null,
    channelTitle: "External channel",
    channelYoutubeId: "UCRLTEST0000000000000001",
    publishedAt: new Date("2026-06-01T00:00:00Z"),
    durationS: 600,
    viewCount: 1000,
    fetchedAt: new Date(),
    expiresAt: new Date(Date.now() + 86400000),
    fresh: true,
    ...partial,
  };
}

test("RL20 retrieve returns a capped subset and refuses a whole-drawer dump", () => {
  assert.equal(LIBRARY_PERSISTENCE_CAP, null);
  const items = Array.from({ length: 20 }, (_, i) =>
    item({
      id: `pin-${i}`,
      kind: "video",
      youtubeId: `RLFvid20${String(i).padStart(3, "0")}`,
      url: `https://youtu.be/RLFvid20${String(i).padStart(3, "0")}`,
      title: `Pin ${i} chess endgame`,
    }),
  );
  const discovered = Array.from({ length: 30 }, (_, i) =>
    pub({
      youtubeId: `dsc${String(i).padStart(8, "0")}`,
      title: `Discovered opening ${i}`,
    }),
  );
  const hits = searchCollectionEvidence({
    query: "chess endgame",
    items,
    discovered,
    publicByYoutubeId: {},
  });
  assert.ok(hits.length <= LIBRARY_RETRIEVE_CAP);
  assert.ok(hits.some((hit) => /endgame/i.test(hit.title)));
  assert.throws(
    () => refuseLibraryPromptDump({ hits: items, availableCount: items.length }),
    OwnedReferenceBoundaryError,
  );
});

test("RL20 get_collection_videos caps discovered public uploads", () => {
  const items = [item({ kind: "video", id: "pin-1", youtubeId: "RLFvidPIN01", title: "Pinned", url: "https://youtu.be/RLFvidPIN01" })];
  const discovered = Array.from({ length: 40 }, (_, i) =>
    pub({
      youtubeId: `dsc${String(i).padStart(8, "0")}`,
      title: `Upload ${i}`,
      publishedAt: new Date(Date.UTC(2026, 5, 40 - i)),
    }),
  );
  const hits = getCollectionVideosEvidence({
    items,
    discovered,
    publicByYoutubeId: {},
  });
  assert.equal(hits.length, LIBRARY_RETRIEVE_CAP);
  assert.equal(hits[0]?.itemId, "pin-1");
});

test("RL21 Ask Teal answer cites retrieved titles and not the whole drawer", () => {
  const retrieved = [
    {
      itemId: "pin-1",
      youtubeId: "RLFvidPIN01",
      kind: "video" as const,
      title: "Sicilian traps",
      notes: "study the hook",
      channelTitle: "Chess channel",
      url: "https://youtu.be/RLFvidPIN01",
      thumbUrl: null,
      publishedAt: null,
      durationS: null,
      viewCount: null,
      source: "pin" as const,
      evidenceClass: "reference" as const,
    },
  ];
  const answer = formatLibraryAskAnswer({
    collectionName: "Chess",
    query: "what traps are they covering",
    retrieved,
    availableCount: 40,
  });
  assert.match(answer, /Sicilian traps/);
  // Creator-facing: no guardrail copy. The subset rule is enforced by retrieve caps (RL13/RL20).
  assert.doesNotMatch(answer, /subset|Never owned|Channel Brain/i);
  assert.doesNotMatch(answer, /\bCTR\b|\blift\b/i);
  assert.ok(!answer.includes("40 items loaded"));
});

test("RL22 attach expansion never includes the whole library past the attach cap", () => {
  const items = Array.from({ length: 20 }, (_, i) =>
    item({
      id: `ch-${i}`,
      kind: "channel",
      collectionIds: ["col-1"],
      youtubeId: `UCRLTEST00000000000000${String(i).padStart(2, "0")}`,
    }),
  );
  const selected = expandAttachSelection({
    itemIds: [],
    collectionIds: ["col-1"],
    items,
  });
  assert.equal(selected.length, LIBRARY_ATTACH_CAP);
  assert.equal(LIBRARY_ATTACH_CAP < 20, true);
});
