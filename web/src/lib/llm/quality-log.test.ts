import assert from "node:assert/strict";
import test from "node:test";
import { noteQuality, summarizeQuality, withQualityLog } from "./quality-log.ts";

test("the quality log sees only the events of its own scope", async () => {
  noteQuality({ task: "script", schemaName: "outside", outcome: "template", issues: [] });
  const { value, events } = await withQualityLog(async () => {
    noteQuality({ task: "package", schemaName: "packagesResult", outcome: "repaired", issues: [] });
    await Promise.resolve();
    noteQuality({ task: "thumbnail", schemaName: "thumbnailsResult", outcome: "ok", issues: [] });
    return 7;
  });
  assert.equal(value, 7);
  assert.deepEqual(events.map((event) => event.schemaName), ["packagesResult", "thumbnailsResult"]);
});

test("a stage that used any template is marked template, with the reason", () => {
  const quality = summarizeQuality([
    { task: "package", schemaName: "packagesResult", outcome: "improved", issues: [] },
    { task: "thumbnail", schemaName: "thumbnailsResult", outcome: "template", issues: ["LLM request timed out"] },
  ]);
  assert.deepEqual(quality, { source: "template", fixes: 1, notes: ["thumbnailsResult: template (LLM request timed out)"] });
});

test("a stage with only model answers is Teal's work; no events means nothing to record", () => {
  assert.equal(summarizeQuality([{ task: "kit", schemaName: "kitResult", outcome: "ok", issues: [] }])?.source, "teal");
  assert.equal(summarizeQuality([]), null);
});
