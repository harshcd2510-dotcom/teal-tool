import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyKitPack,
  emptyResearchPack,
  localEditRewrite,
  localKitRewrite,
  localPackRewrite,
  localResearchRewrite,
  looksSpoken,
  quietTitle,
  rewriteHookLocal,
  tightenProse,
} from "./ask-local.ts";
import type { EditPlanRow } from "./production-package.ts";

function editRow(overrides: Partial<EditPlanRow> = {}): EditPlanRow {
  return {
    timeLabel: "00:00–00:20",
    beat: "Hook",
    speakRef: "→ Script · Hook",
    onScreen: "A-roll",
    capture: "Two-camera interview",
    resources: "",
    motionCue: "Hold",
    ...overrides,
  };
}

test("quietTitle strips clickbait and falls back when the cleaned title is empty of change", () => {
  assert.equal(quietTitle("You won't believe this insane trick!!!", "Overtime clocks"), "this trick");
  assert.equal(quietTitle("Night shift overtime", "Night shift overtime"), "Night shift overtime");
  assert.equal(
    quietTitle(
      "A title that will waste the second half of this line on filler",
      "A title that will waste the second half of this line on filler",
    ),
    "A title",
  );
});

test("tightenProse drops filler, and prefixes short unchanged copy", () => {
  assert.equal(
    tightenProse("Really just start now. Then actually finish the walkthrough here."),
    "start now. Then finish the walkthrough here.",
  );
  assert.equal(tightenProse("Keep going."), "Keep this tight: Keep going.");
});

test("rewriteHookLocal leads with the no-wind-up line and caps at 80 words", () => {
  assert.equal(
    rewriteHookLocal(
      "Really just start now. Then actually finish the walkthrough here.",
      "Overtime clocks",
    ),
    "Here's Overtime clocks without the wind-up. start now. Then finish the walkthrough here.",
  );
  const padded = Array.from({ length: 100 }, (_, i) => `w${i}`).join(" ");
  const capped = rewriteHookLocal(padded, "Overtime clocks");
  assert.equal(capped.startsWith("Here's Overtime clocks without the wind-up."), true);
  assert.equal(capped.split(/\s+/).length, 80);
  assert.match(capped, /\.$/);
});

test("locked sections keep talking points and spoken text; unlocked hook and body rewrite", () => {
  const lockedHook = "Keep this hook spoken line exactly as written for the lock test.";
  const lockedPoints = "locked hook talking points stay put for the lock test.";
  const lockedBody = "Locked body spoken lines must not change even when the pack rewrite runs.";
  const lockedBodyPoints = "locked body talking points stay put for the lock test.";
  const openBody = "Body spoken lines for the walkthrough stay long enough to rewrite.";
  const next = localPackRewrite({
    prompt: "tighten the script",
    topic: "Overtime clocks",
    title: "You won't believe this insane overtime clock!!!",
    sections: [
      { idx: 0, talkingPoints: lockedPoints, fullScript: lockedHook, locked: true },
      { idx: 1, talkingPoints: lockedBodyPoints, fullScript: lockedBody, locked: true },
      {
        idx: 2,
        talkingPoints: "open body talking points for the walkthrough",
        fullScript: openBody,
        locked: false,
      },
    ],
    packages: [],
    moments: [],
  });
  assert.equal(next.title, "this overtime clock");
  assert.deepEqual(next.sections[0], {
    idx: 0,
    talkingPoints: lockedPoints,
    fullScript: lockedHook,
  });
  assert.deepEqual(next.sections[1], {
    idx: 1,
    talkingPoints: lockedBodyPoints,
    fullScript: lockedBody,
  });
  assert.notEqual(next.sections[2]?.talkingPoints, "open body talking points for the walkthrough");
  assert.notEqual(next.sections[2]?.fullScript, openBody);
});

test("unlocked hook uses rewriteHookLocal; technical prompt suffixes unlocked talking points only", () => {
  const hook = "Really just start now. Then actually finish the walkthrough here.";
  const lockedPoints = "do not suffix these locked talking points.";
  const next = localPackRewrite({
    prompt: "make this video more technical",
    topic: "Overtime clocks",
    title: "Overtime clocks",
    sections: [
      { idx: 0, talkingPoints: "Really just name the overtime clock.", fullScript: hook, locked: false },
      {
        idx: 1,
        talkingPoints: lockedPoints,
        fullScript: "Locked body spoken lines must not change even when the pack rewrite runs.",
        locked: true,
      },
      {
        idx: 2,
        talkingPoints: "Really just name the overtime clock on the wall.",
        fullScript: "The overtime clock on the wall is the whole point of this walkthrough.",
        locked: false,
      },
    ],
    packages: [
      {
        slot: "a",
        title: "Overtime clocks",
        thumbSpecJson: { promise: "Show the clock.", renderer: "keep-me" },
      },
    ],
    moments: [
      {
        id: "clip-1",
        title: "Desk clock",
        prompt: "Film the overtime clock, no creator face.",
        clipSpecJson: { renderer: "keep-clip" },
      },
    ],
  });
  assert.equal(
    next.sections[0]?.fullScript,
    "Here's Overtime clocks without the wind-up. start now. Then finish the walkthrough here.",
  );
  assert.equal(
    next.sections[0]?.talkingPoints,
    "name the overtime clock. Name the mechanism, not the vibe.",
  );
  assert.equal(next.sections[1]?.talkingPoints, lockedPoints);
  assert.equal(
    next.sections[1]?.fullScript,
    "Locked body spoken lines must not change even when the pack rewrite runs.",
  );
  assert.equal(
    next.sections[2]?.talkingPoints,
    "name the overtime clock on the wall. Name the mechanism, not the vibe.",
  );
  assert.equal(next.thumbnails[0]?.spec.renderStatus, "deferred");
  assert.equal(next.thumbnails[0]?.spec.renderer, "keep-me");
  assert.match(String(next.thumbnails[0]?.spec.promise), /Name the mechanism\.$/);
  assert.equal(next.clips[0]?.spec.renderer, "keep-clip");
  assert.match(next.clips[0]?.title ?? "", /Mechanism$/);
  assert.match(next.clips[0]?.prompt ?? "", /No creator face unless they opted in\.$/);
});

test("empty research pack and short prompts leave usefulMaterial untouched", () => {
  const pack = emptyResearchPack("Overtime clocks");
  assert.deepEqual(pack.brief, {
    what: "Overtime clocks",
    audience: "",
    promise: "Overtime clocks",
    angle: "",
    format: "",
    length: "",
  });
  assert.deepEqual(pack.usefulMaterial, []);
  assert.equal(localResearchRewrite(pack, "Add hi"), pack);
  assert.equal(localResearchRewrite(pack, "find x"), pack);
});

test("research rewrite types the new item from prompt words and keeps prior rows", () => {
  const pack = {
    ...emptyResearchPack("latency"),
    usefulMaterial: [
      { type: "Fact" as const, content: "existing fact row", source: "Creator notes" },
    ],
  };
  const quoted = localResearchRewrite(pack, "Find a quote about overtime clocks");
  assert.equal(quoted.usefulMaterial.length, 2);
  assert.deepEqual(quoted.usefulMaterial[0], pack.usefulMaterial[0]);
  assert.equal(quoted.usefulMaterial[1]?.type, "Quote");
  assert.equal(quoted.usefulMaterial[1]?.content, "a quote about overtime clocks");
  assert.equal(quoted.usefulMaterial[1]?.source, "Request — verify before filming");

  const stated = localResearchRewrite(emptyResearchPack("latency"), "include a 12% stat");
  assert.equal(stated.usefulMaterial[0]?.type, "Stat");

  const story = localResearchRewrite(emptyResearchPack("latency"), "Add a story about night shift");
  assert.equal(story.usefulMaterial[0]?.type, "Story");

  const fact = localResearchRewrite(emptyResearchPack("latency"), "Add a note about night shift");
  assert.equal(fact.usefulMaterial[0]?.type, "Fact");
});

test("looksSpoken is true for a long quote or more than 40 words", () => {
  assert.equal(looksSpoken(`"${"x".repeat(40)}"`), true);
  assert.equal(looksSpoken("short"), false);
  assert.equal(looksSpoken(Array.from({ length: 41 }, (_, i) => `w${i}`).join(" ")), true);
  assert.equal(looksSpoken(Array.from({ length: 40 }, (_, i) => `w${i}`).join(" ")), false);
});

test("edit rewrite: already-solo capture stays; motion cues rewrite without touching speakRef", () => {
  const solo = localEditRewrite(
    { rows: [editRow({ capture: "A-roll · solo desk setup" })] },
    "Make this easier to shoot alone",
  );
  assert.equal(solo.rows[0]?.capture, "A-roll · solo desk setup");
  assert.equal(solo.rows[0]?.speakRef, "→ Script · Hook");

  const motion = localEditRewrite(
    {
      rows: [
        editRow({ motionCue: "Hold" }),
        editRow({ timeLabel: "01:00–01:40", beat: "Walkthrough", motionCue: "Hold" }),
      ],
    },
    "Add a kinetic punch-in",
  );
  assert.equal(motion.rows[0]?.motionCue, "1.15× punch-in on the promise, then hold");
  assert.equal(motion.rows[1]?.motionCue, "Slow push on the decision, no whip-pan");
  assert.equal(motion.rows[0]?.speakRef, "→ Script · Hook");
  assert.equal(motion.rows[0]?.capture, "Two-camera interview");
});

test("edit rewrite: empty plan grows a row; empty cue is a no-op; spoken cue keeps A-roll capture", () => {
  assert.deepEqual(localEditRewrite({ rows: [] }, "   "), { rows: [] });
  const seeded = localEditRewrite({ rows: [] }, "Add a B-roll of the overtime clock at 01:15");
  assert.equal(seeded.rows.length, 1);
  assert.equal(seeded.rows[0]?.timeLabel, "01:15–01:15");
  assert.equal(seeded.rows[0]?.capture, "a B-roll of the overtime clock at 01:15");
  assert.equal(seeded.rows[0]?.motionCue, "Static A-roll hold");
  assert.equal(seeded.rows[0]?.speakRef, "→ Script");

  const spoken = `"${"The overtime clock on the wall is the whole spoken beat we keep.".repeat(1)}"`;
  assert.equal(looksSpoken(spoken), true);
  const fromSpoken = localEditRewrite({ rows: [] }, `Add ${spoken}`);
  assert.equal(fromSpoken.rows[0]?.capture, "A-roll");
});

test("kit rewrite: description and checklist leave chapters/tags; empty tokens are a no-op", () => {
  const kit = { ...emptyKitPack("Latency"), chapters: "00:00 Hook", tags: ["perf"], checklist: ["mic"] };
  const described = localKitRewrite(kit, "Rewrite the description to mention overtime clocks");
  assert.equal(
    described.description,
    "Latency\n\nRewrite the description to mention overtime clocks",
  );
  assert.equal(described.chapters, "00:00 Hook");
  assert.deepEqual(described.tags, ["perf"]);

  const checked = localKitRewrite(kit, "Add a checklist item for captions");
  assert.deepEqual(checked.checklist, ["mic", "Add a checklist item for captions"]);
  assert.equal(checked.chapters, "00:00 Hook");

  const untouched = localKitRewrite(kit, "!!!");
  assert.deepEqual(untouched, kit);

  const tagged = localKitRewrite(emptyKitPack("Latency"), "TypeScript overtime");
  assert.deepEqual(tagged.tags, ["typescript", "overtime"]);
  assert.equal(tagged.chapters, "");
});
