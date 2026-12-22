import assert from "node:assert/strict";
import test from "node:test";
import {
  chunkIds,
  parseVideoAverageViewPercentage,
  selectRetentionQueue,
} from "./retention-queue.ts";

test("selectRetentionQueue puts regular and Shorts before replays", () => {
  const queued = selectRetentionQueue(
    [
      { id: "r1", catalogKind: "replay" },
      { id: "s1", catalogKind: "short" },
      { id: "v1", catalogKind: "regular" },
      { id: "r2", catalogKind: "replay" },
    ],
    3,
  );
  assert.deepEqual(
    queued.map((row) => row.id),
    ["s1", "v1", "r1"],
  );
});

test("parseVideoAverageViewPercentage reads column headers, not elapsed-curve slot 3", () => {
  const parsed = parseVideoAverageViewPercentage({
    columnHeaders: [{ name: "video" }, { name: "averageViewPercentage" }],
    rows: [
      ["abc", 41.2],
      ["def", 12],
    ],
  });
  assert.equal(parsed.get("abc"), 41.2);
  assert.equal(parsed.get("def"), 12);
});

test("parseVideoAverageViewPercentage drops 0 and >100 hold", () => {
  const parsed = parseVideoAverageViewPercentage({
    columnHeaders: [{ name: "video" }, { name: "averageViewPercentage" }],
    rows: [
      ["ok", 40],
      ["zero", 0],
      ["impossible", 129.11],
    ],
  });
  assert.equal(parsed.size, 1);
  assert.equal(parsed.get("ok"), 40);
});

test("chunkIds splits Analytics video filters", () => {
  assert.deepEqual(chunkIds(["a", "b", "c", "d"], 2), [
    ["a", "b"],
    ["c", "d"],
  ]);
  assert.deepEqual(chunkIds([]), []);
});
