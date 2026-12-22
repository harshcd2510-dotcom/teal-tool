import assert from "node:assert/strict";
import test from "node:test";
import { syncDependentsAfterScriptChange } from "./producer-sync.ts";

function words(n: number): string {
  return Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
}

test("script word-count change refreshes Edit timecodes and Kit chapters without rewriting Research", () => {
  const result = syncDependentsAfterScriptChange({
    sections: [
      {
        idx: 0,
        title: "Hook",
        startLabel: "00:00",
        estS: 20,
        talkingPoints: "open",
        fullScript: words(50),
        visualCue: "A-roll",
      },
      {
        idx: 1,
        title: "Walkthrough",
        startLabel: "00:20",
        estS: 40,
        talkingPoints: "body",
        fullScript: words(200),
        visualCue: "Code walkthrough",
      },
    ],
    moments: [],
    existingEdit: {
      rows: [
        {
          timeLabel: "00:00–00:20",
          beat: "Hook",
          speakRef: "→ Script · Hook",
          onScreen: "Keep this custom on-screen",
          capture: "Solo A-roll",
          resources: "",
          motionCue: "Custom punch-in",
        },
      ],
    },
    existingKit: {
      title: "Kept title",
      description: "Kept description",
      chapters: "00:00 Hook\n00:20 Walkthrough",
      tags: ["kept"],
      checklist: ["Paste title"],
      sources: null,
    },
    title: "Kept title",
    topic: "TypeScript latency",
    includePublishSources: false,
  });

  assert.equal(result.kit.title, "Kept title");
  assert.match(result.kit.description, /Chapters/i);
  assert.match(result.kit.description, new RegExp(result.sections[0]!.startLabel));
  assert.match(result.kit.description, new RegExp(result.sections[1]!.startLabel));
  assert.notEqual(result.kit.description, "Kept description");
  assert.deepEqual(result.kit.tags, ["kept"]);
  assert.match(result.kit.chapters, new RegExp(`^${result.sections[0]!.startLabel} Hook`, "m"));
  assert.match(result.kit.chapters, new RegExp(`${result.sections[1]!.startLabel} Walkthrough`));
  assert.equal(result.editPlan.rows[0]?.onScreen, "Keep this custom on-screen");
  assert.equal(result.editPlan.rows[0]?.motionCue, "Custom punch-in");
  assert.equal(result.editPlan.rows[1]?.timeLabel.startsWith(result.sections[1]!.startLabel), true);
  assert.notEqual(result.editPlan.rows[1]?.timeLabel, "00:20–01:00");
});
