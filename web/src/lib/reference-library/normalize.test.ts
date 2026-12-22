import assert from "node:assert/strict";
import test from "node:test";
import {
  COLLECTION_NAME_MAX,
  LABEL_COUNT_MAX,
  LABEL_MAX,
  NOTES_MAX,
  TITLE_MAX,
  filterLibraryItems,
  itemMatchesQuery,
  normalizeCollectionName,
  normalizeNotes,
  normalizeStyleLabels,
  normalizeTitle,
} from "./normalize.ts";
import type { ReferenceItemRecord } from "./types.ts";

function item(overrides: Partial<ReferenceItemRecord> = {}): ReferenceItemRecord {
  return {
    id: "item-1",
    userId: "user-1",
    kind: "video",
    url: "https://youtu.be/abc123",
    youtubeId: "abc123",
    canonicalKey: "yt:abc123",
    title: "Clean talking-head title",
    notes: "Studio lighting notes",
    styleLabels: ["clean"],
    selected: false,
    collectionIds: ["col-a"],
    evidenceClass: "reference",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

test("length caps are the exported maxima", () => {
  assert.equal(COLLECTION_NAME_MAX, 80);
  assert.equal(NOTES_MAX, 4000);
  assert.equal(TITLE_MAX, 200);
  assert.equal(LABEL_MAX, 40);
  assert.equal(LABEL_COUNT_MAX, 32);
});

test("normalizeCollectionName trims, collapses whitespace, and clips to COLLECTION_NAME_MAX", () => {
  assert.equal(normalizeCollectionName("  Face   cams  "), "Face cams");
  assert.equal(normalizeCollectionName("x".repeat(COLLECTION_NAME_MAX + 5)).length, COLLECTION_NAME_MAX);
});

test("normalizeNotes trims, maps blank to null, and clips without collapsing inner whitespace", () => {
  assert.equal(normalizeNotes(null), null);
  assert.equal(normalizeNotes("   "), null);
  assert.equal(normalizeNotes("  keep\n\nnewlines  "), "keep\n\nnewlines");
  assert.equal(normalizeNotes("n".repeat(NOTES_MAX + 10))?.length, NOTES_MAX);
});

test("normalizeTitle trims, collapses whitespace, and clips to TITLE_MAX", () => {
  assert.equal(normalizeTitle(undefined), null);
  assert.equal(normalizeTitle("   "), null);
  assert.equal(normalizeTitle("  Two   words  "), "Two words");
  assert.equal(normalizeTitle("t".repeat(TITLE_MAX + 1))?.length, TITLE_MAX);
});

test("normalizeStyleLabels accepts a string or array, trims, clips, and de-duplicates case-insensitively", () => {
  assert.deepEqual(normalizeStyleLabels("Clean,  clean ; Bold\nFace cam"), ["Clean", "Bold", "Face cam"]);
  assert.deepEqual(normalizeStyleLabels(["  Clean  ", "CLEAN", "bold"]), ["Clean", "bold"]);
  assert.deepEqual(normalizeStyleLabels(null), []);
  assert.deepEqual(normalizeStyleLabels(""), []);
  assert.equal(normalizeStyleLabels(["a".repeat(LABEL_MAX + 8)])[0]?.length, LABEL_MAX);
  assert.equal(normalizeStyleLabels(Array.from({ length: LABEL_COUNT_MAX + 5 }, (_, i) => `l${i}`)).length, LABEL_COUNT_MAX);
});

test("itemMatchesQuery is true for a blank needle and searches title, notes, labels, and extras", () => {
  const sample = item({ styleLabels: ["warm grade"] });
  assert.equal(itemMatchesQuery(sample, "   "), true);
  assert.equal(itemMatchesQuery(sample, "talking-head"), true);
  assert.equal(itemMatchesQuery(sample, "studio lighting"), true);
  assert.equal(itemMatchesQuery(sample, "abc123"), true);
  assert.equal(itemMatchesQuery(sample, "warm grade"), true);
  assert.equal(itemMatchesQuery(sample, "video"), true);
  assert.equal(itemMatchesQuery(sample, "missing-term"), false);
  assert.equal(itemMatchesQuery(sample, "face-cams", ["@face-cams"]), true);
});

test("filterLibraryItems applies kind, collection, and query including extraById", () => {
  const videoA = item({ id: "a", kind: "video", collectionIds: ["col-a"], title: "Alpha cut" });
  const videoB = item({
    id: "b",
    kind: "video",
    collectionIds: ["col-b"],
    title: "Beta cut",
    notes: null,
    url: null,
    youtubeId: null,
    canonicalKey: null,
    styleLabels: [],
  });
  const channel = item({ id: "c", kind: "channel", collectionIds: ["col-a"], title: "Alpha channel" });
  const items = [videoA, videoB, channel];

  assert.deepEqual(
    filterLibraryItems(items, { kind: "video" }).map((row) => row.id),
    ["a", "b"],
  );
  assert.deepEqual(
    filterLibraryItems(items, { collectionId: "col-a" }).map((row) => row.id),
    ["a", "c"],
  );
  assert.deepEqual(
    filterLibraryItems(items, { q: "alpha" }).map((row) => row.id),
    ["a", "c"],
  );
  assert.deepEqual(
    filterLibraryItems(items, { kind: "video", collectionId: "col-b", q: "beta" }).map((row) => row.id),
    ["b"],
  );
  assert.deepEqual(
    filterLibraryItems(items, { q: "secret-tag" }, { b: ["secret-tag"] }).map((row) => row.id),
    ["b"],
  );
  assert.deepEqual(filterLibraryItems(items, {}).map((row) => row.id), ["a", "b", "c"]);
});
