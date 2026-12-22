import assert from "node:assert/strict";
import test from "node:test";
import { buildWorkFeed, filterWork, parseWorkFilter, workFilterCounts } from "./feed.ts";

const feed = buildWorkFeed({
  videos: [{ id: "v1", title: "Sicilian in 60s", status: "Ready", updatedAt: new Date("2026-09-27T10:00:00Z") }],
  chats: [{ id: "c1", title: "Channel overview", preview: "Phase 1: foundation", updatedAt: new Date("2026-09-29T10:00:00Z") }],
  sessions: [
    { id: "s1", tool: "packaging", title: "French Defense", preview: "French Defense", runCount: 3, updatedAt: new Date("2026-09-28T10:00:00Z") },
    { id: "s2", tool: "ideas", title: "Stoicism", preview: "Stoicism", runCount: 1, updatedAt: new Date("2026-09-26T10:00:00Z") },
  ],
});

test("My Work merges everything, newest first, with links back to the exact place", () => {
  assert.deepEqual(feed.map((item) => item.key), ["doctor:c1", "tool:s1", "video:v1", "tool:s2"]);
  assert.equal(feed[0]?.href, "/analytics?chat=c1&view=full#channel-doctor");
  assert.equal(feed[1]?.href, "/tools/packaging?session=s1");
  assert.equal(feed[1]?.filter, "thumbnails");
  assert.equal(feed[1]?.detail, "3 runs");
  assert.equal(feed[2]?.href, "/videos/v1");
  assert.equal(feed[3]?.filter, "research");
  assert.equal(feed[3]?.detail, "");
});

test("filters and search narrow the list; only non-empty chips show", () => {
  assert.deepEqual(filterWork(feed, { filter: "videos", query: "" }).map((item) => item.key), ["video:v1"]);
  assert.deepEqual(filterWork(feed, { filter: null, query: "phase" }).map((item) => item.key), ["doctor:c1"]);
  assert.deepEqual(
    workFilterCounts(feed).map((chip) => `${chip.id}:${chip.count}`),
    ["videos:1", "doctor:1", "thumbnails:1", "research:1"],
  );
  assert.deepEqual(workFilterCounts(feed, "script").map((chip) => `${chip.id}:${chip.count}`), [
    "videos:1",
    "doctor:1",
    "script:0",
    "thumbnails:1",
    "research:1",
  ]);
  assert.equal(parseWorkFilter("research"), "research");
  assert.equal(parseWorkFilter("nope"), null);
});
