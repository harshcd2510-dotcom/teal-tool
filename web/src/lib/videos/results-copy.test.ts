import assert from "node:assert/strict";
import test from "node:test";
import {
  CATALOG_STATS_PENDING,
  NO_LESSON_YET,
  RESULTS_HONESTY,
  actorCopy,
  catalogStatLines,
  formatInterventionAt,
  interventionTimelineCopy,
  lessonAppliedCopy,
  lessonConfidenceCopy,
  lessonKindCopy,
  resultsNarrative,
  type InterventionCopyInput,
} from "./results-copy.ts";

function event(partial: Partial<InterventionCopyInput> & Pick<InterventionCopyInput, "stage" | "block">): InterventionCopyInput {
  return {
    actor: "system",
    beforeJson: null,
    afterJson: null,
    ...partial,
  };
}

test("honesty constants stay the existing strings", () => {
  assert.equal(
    RESULTS_HONESTY,
    "CTR is packaging (Reach file, ~48h). Retention is content. Studio Test & Compare winner is watch-time share.",
  );
  assert.equal(CATALOG_STATS_PENDING, "Reach/retention not in yet — syncing, not invented.");
  assert.equal(NO_LESSON_YET, "No lesson yet. It lands after Reach + retention, not from a toast.");
});

test("resultsNarrative branches on rescue vs unmatched vs matched YouTube id", () => {
  assert.equal(
    resultsNarrative({ kind: "rescue", youtubeVideoId: "yt123" }),
    "This Video is a new package for an already-published YouTube id. Charts wait for Reach after you run Studio Test & Compare and come back.",
  );
  assert.equal(
    resultsNarrative({ kind: "rescue", youtubeVideoId: null }),
    "The intervention log already exists. Match a published YouTube id to learn — we will not invent CTR or lift.",
  );
  assert.equal(
    resultsNarrative({ kind: "next", youtubeVideoId: null }),
    "The intervention log already exists. Match a published YouTube id to learn — we will not invent CTR or lift.",
  );
  assert.equal(
    resultsNarrative({ kind: "next", youtubeVideoId: "yt123" }),
    "This Video is matched to a YouTube id. Views and hold below are catalog facts when they exist, not forecasts.",
  );
  assert.equal(
    resultsNarrative({ kind: "partial_tool", youtubeVideoId: "yt123" }),
    "This Video is matched to a YouTube id. Views and hold below are catalog facts when they exist, not forecasts.",
  );
});

test("catalogStatLines formats views and hold and marks pending when either is missing", () => {
  assert.deepEqual(catalogStatLines(null), { title: null, views: null, hold: null, pending: true });
  assert.deepEqual(
    catalogStatLines({
      youtubeVideoId: "yt1",
      title: "Cut title",
      viewCount: 12345,
      avgViewPercentage: 41.6,
    }),
    { title: "Cut title", views: "12,345 views", hold: "42% held", pending: false },
  );
  assert.deepEqual(
    catalogStatLines({
      youtubeVideoId: "yt1",
      title: "Cut title",
      viewCount: null,
      avgViewPercentage: 40,
    }),
    { title: "Cut title", views: null, hold: "40% held", pending: true },
  );
  assert.deepEqual(
    catalogStatLines({
      youtubeVideoId: "yt1",
      title: "Cut title",
      viewCount: 10,
      avgViewPercentage: null,
    }),
    { title: "Cut title", views: "10 views", hold: null, pending: true },
  );
});

test("actorCopy, lesson kind/confidence/applied, and formatInterventionAt", () => {
  assert.equal(actorCopy("user"), "you");
  assert.equal(actorCopy("ask"), "Ask Teal");
  assert.equal(actorCopy("system"), "system");

  assert.equal(lessonKindCopy("packaging"), "Packaging");
  assert.equal(lessonKindCopy("content"), "Content");
  assert.equal(lessonKindCopy("structure"), "Structure");

  assert.equal(lessonConfidenceCopy("low"), "low confidence");
  assert.equal(lessonConfidenceCopy("medium"), "medium confidence");
  assert.equal(lessonConfidenceCopy("high"), "high confidence");

  assert.equal(lessonAppliedCopy(true), "Applied on later Cuts");
  assert.equal(lessonAppliedCopy(false), "Not applied yet");

  const at = new Date("2026-03-15T14:05:00Z");
  assert.equal(
    formatInterventionAt(at),
    at.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }),
  );
});

test("interventionTimelineCopy: recommended and chose package/hook", () => {
  assert.equal(
    interventionTimelineCopy(
      event({ stage: "recommended", block: "package", afterJson: [{ title: "A" }, { title: "B" }] }),
    ),
    "Recommended packages: “A”; “B”.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "recommended", block: "package", afterJson: { title: "Only" } })),
    "Recommended packages: “Only”.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "recommended", block: "package", afterJson: [] })),
    "Recommended a package set.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "recommended", block: "hook", afterJson: { title: "Cold open" } })),
    "Recommended hook “Cold open”.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "recommended", block: "hook", afterJson: {} })),
    "Recommended a hook.",
  );
  assert.equal(
    interventionTimelineCopy(
      event({ stage: "chose", block: "package", afterJson: { title: "Face cam", job: "tutorial" } }),
    ),
    "Chose “Face cam” for tutorial.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "chose", block: "package", afterJson: { title: "Face cam" } })),
    "Chose “Face cam”.",
  );
  assert.equal(interventionTimelineCopy(event({ stage: "chose", block: "package" })), "Chose a package.");
});

test("interventionTimelineCopy: changed title, thumb, hook, section, broll, publish, trays", () => {
  assert.equal(
    interventionTimelineCopy(
      event({
        stage: "changed",
        block: "title",
        beforeJson: { title: "Old" },
        afterJson: { title: "New" },
      }),
    ),
    "Changed title from “Old” to “New”.",
  );
  assert.equal(
    interventionTimelineCopy(
      event({
        stage: "changed",
        block: "title",
        beforeJson: { title: "Same" },
        afterJson: { title: "Same" },
      }),
    ),
    "Changed title to “Same”.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "changed", block: "title", afterJson: { title: "Only to" } })),
    "Changed title to “Only to”.",
  );
  assert.equal(interventionTimelineCopy(event({ stage: "changed", block: "title" })), "Changed the title.");
  assert.equal(interventionTimelineCopy(event({ stage: "changed", block: "thumb" })), "Changed the thumbnail.");

  assert.equal(
    interventionTimelineCopy(
      event({
        stage: "changed",
        block: "hook",
        beforeJson: { locked: false },
        afterJson: { locked: true },
      }),
    ),
    "Locked the hook.",
  );
  assert.equal(
    interventionTimelineCopy(
      event({
        stage: "changed",
        block: "hook",
        beforeJson: { locked: true },
        afterJson: { locked: false },
      }),
    ),
    "Unlocked the hook.",
  );
  assert.equal(interventionTimelineCopy(event({ stage: "changed", block: "hook" })), "Rewrote the hook.");
  assert.equal(
    interventionTimelineCopy(
      event({
        stage: "changed",
        block: "section",
        beforeJson: { locked: false },
        afterJson: { locked: true, idx: 3 },
      }),
    ),
    "Locked section 3.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "changed", block: "section", afterJson: { idx: 2 } })),
    "Changed section 2.",
  );
  assert.equal(interventionTimelineCopy(event({ stage: "changed", block: "section" })), "Changed a section.");

  assert.equal(
    interventionTimelineCopy(event({ stage: "changed", block: "broll", afterJson: { kind: "film" } })),
    "Marked a filmed B-roll moment ready.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "changed", block: "broll", afterJson: { generationsUsed: 1 } })),
    "Generated a B-roll clip.",
  );
  assert.equal(interventionTimelineCopy(event({ stage: "changed", block: "broll" })), "Changed a B-roll moment.");

  assert.equal(
    interventionTimelineCopy(event({ stage: "changed", block: "publish", afterJson: { likeness: "approved" } })),
    "Approved likeness for this Publish kit.",
  );
  assert.equal(interventionTimelineCopy(event({ stage: "changed", block: "publish" })), "Changed the publish kit.");
  assert.equal(
    interventionTimelineCopy(event({ stage: "changed", block: "research" })),
    "Updated the Research tray. Script left alone.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "changed", block: "edit" })),
    "Updated the Edit Plan. Spoken script left alone.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "changed", block: "kit" })),
    "Updated the Kit Deck. Spoken script left alone.",
  );
});

test("interventionTimelineCopy: published, metrics, lesson, and fallback", () => {
  assert.equal(
    interventionTimelineCopy(event({ stage: "published", block: "publish", afterJson: { youtubeVideoId: "yt9" } })),
    "Matched published YouTube id yt9.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "published", block: "publish" })),
    "Matched a published YouTube id.",
  );
  assert.equal(
    interventionTimelineCopy(
      event({
        stage: "metrics",
        block: "publish",
        afterJson: { impressions: 12345, browseCtr: 4, searchCtr: 6.1, hold: 41.6 },
      }),
    ),
    "Logged stored facts · 12,345 thumbnail impressions · browse CTR 4.0% · search CTR 6.1% · 42% held. Not a forecast.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "metrics", block: "publish", afterJson: {} })),
    "Logged stored Reach and retention facts. Nothing invented.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "lesson", block: "package" })),
    "Recorded a lesson from stored Reach and retention on this Video.",
  );
  assert.equal(
    interventionTimelineCopy(event({ stage: "recommended", block: "title" })),
    "Recommended title.",
  );
});
