import assert from "node:assert/strict";
import test from "node:test";
import { relativeTime } from "./relative-time.ts";

test("relativeTime reads like a chat list", () => {
  const now = new Date("2026-09-29T12:00:00Z");
  assert.equal(relativeTime(new Date("2026-09-29T11:59:40Z"), now), "now");
  assert.equal(relativeTime(new Date("2026-09-29T11:03:00Z"), now), "57m");
  assert.equal(relativeTime("2026-09-29T09:00:00Z", now), "3h");
  assert.equal(relativeTime("2026-09-27T12:00:00Z", now), "2d");
  assert.equal(relativeTime("2026-09-12T12:00:00Z", now), "Sep 12");
  assert.equal(relativeTime("2025-09-12T12:00:00Z", now), "Sep 12, 2025");
});
