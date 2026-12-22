import assert from "node:assert/strict";
import test from "node:test";
import type { IntelligenceBundle, IntelligenceClaim } from "../intelligence/types.ts";
import {
  allowedPercentFigures,
  claimsById,
  doctorCopyLeaksAssistantName,
  groundDoctorDraft,
  groundDoctorDraftWithReason,
  hasForbiddenForecastLanguage,
  percentFigures,
  tidyDoctorMarkdown,
} from "./sanitize.ts";
import type { DoctorLlmDraft } from "./types.ts";

function claim(input: Pick<IntelligenceClaim, "id" | "text"> & Partial<IntelligenceClaim>): IntelligenceClaim {
  return {
    kind: "observation",
    scope: "channel",
    topic: "packaging",
    provenance: { sourceType: "youtube_analytics" },
    freshness: "channel_live",
    ...input,
  };
}

function bundle(input: Partial<IntelligenceBundle> = {}): IntelligenceBundle {
  return {
    channelId: "chan-a",
    memoryOn: true,
    claims: [],
    unknowns: [],
    ...input,
  };
}

function draft(input: Partial<DoctorLlmDraft> & Pick<DoctorLlmDraft, "answer">): DoctorLlmDraft {
  return { claimIds: [], silence: false, ...input };
}

const browseCtr = claim({
  id: "c-browse",
  text: "Browse CTR median is 4.2% on this channel.",
  evidence: ["Search CTR 1.1% in the same window."],
});

test("tidyDoctorMarkdown keeps markdown structure and collapses extra blank lines", () => {
  const cleaned = tidyDoctorMarkdown("  **Quick read**\n\n\n\n- Keep the hook tight.  \n    - then film\n");
  assert.equal(cleaned, "**Quick read**\n\n- Keep the hook tight.\n    - then film");
});

test("tidyDoctorMarkdown strips meta-caveats and leftover +percent forecast tokens", () => {
  const cleaned = tidyDoctorMarkdown(
    "Browse is 4.2% (not a forecast).\nThis is correlation only.\nCTR moved +3% last week.",
  );
  assert.equal(cleaned, "Browse is 4.2%.\n\nCTR moved last week.");
  assert.doesNotMatch(cleaned, /not a forecast|correlation only|\+3%/i);
});

test("percentFigures returns the numeric tokens without the percent sign", () => {
  assert.deepEqual(percentFigures("Browse 4.2% and search 1.1 %."), ["4.2", "1.1"]);
  assert.deepEqual(percentFigures("no percents here"), []);
});

test("allowedPercentFigures unions figures from claim text and evidence", () => {
  const allowed = allowedPercentFigures([browseCtr]);
  assert.deepEqual([...allowed].sort(), ["1.1", "4.2"]);
});

test("claimsById preserves id order, skips missing ids, and reads unknowns", () => {
  const unknown = claim({ id: "u-hold", kind: "unknown", text: "Hold % is too thin to quote." });
  const found = claimsById(
    bundle({ claims: [browseCtr], unknowns: [unknown] }),
    ["u-hold", "missing", "c-browse", "u-hold"],
  );
  assert.deepEqual(
    found.map((row) => row.id),
    ["u-hold", "c-browse", "u-hold"],
  );
});

test("hasForbiddenForecastLanguage matches the forbidden tokens, not a plain percent", () => {
  assert.equal(hasForbiddenForecastLanguage("Browse CTR is 4.2%."), false);
  assert.equal(hasForbiddenForecastLanguage("Expect +18% next month."), true);
  assert.equal(hasForbiddenForecastLanguage("Predicted lift is coming."), true);
  assert.equal(hasForbiddenForecastLanguage("CTR will jump."), true);
  assert.equal(hasForbiddenForecastLanguage("This is an audit score."), true);
  assert.equal(hasForbiddenForecastLanguage("Channel health score."), true);
  assert.equal(hasForbiddenForecastLanguage("A lift of views."), true);
});

test("doctorCopyLeaksAssistantName is case-insensitive on Ask Teal and Producer", () => {
  assert.equal(doctorCopyLeaksAssistantName("Channel Doctor can look at Reach."), false);
  assert.equal(doctorCopyLeaksAssistantName("ASK TEAL already answered this."), true);
  assert.equal(doctorCopyLeaksAssistantName("The producer wrote that line."), true);
});

test("a cited percentage that appears on the claim passes grounding", () => {
  const result = groundDoctorDraftWithReason(
    draft({ answer: "Browse CTR sits at 4.2%. Keep the promise tight.", claimIds: ["c-browse"] }),
    bundle({ claims: [browseCtr] }),
  );
  assert.deepEqual(result, {
    ok: true,
    draft: {
      answer: "Browse CTR sits at 4.2%. Keep the promise tight.",
      claimIds: ["c-browse"],
      silence: false,
    },
  });
  assert.ok(groundDoctorDraft(draft({ answer: "Browse CTR sits at 4.2%.", claimIds: ["c-browse"] }), bundle({ claims: [browseCtr] })));
});

test("an unbacked percentage is refused with the invented-percent reason", () => {
  const result = groundDoctorDraftWithReason(
    draft({ answer: "Hold is 27% on this catalog.", claimIds: ["c-browse"] }),
    bundle({ claims: [browseCtr] }),
  );
  assert.deepEqual(result, { ok: false, reason: "invented 27%" });
  assert.equal(
    groundDoctorDraft(draft({ answer: "Hold is 27% on this catalog.", claimIds: ["c-browse"] }), bundle({ claims: [browseCtr] })),
    null,
  );
});

test("citing one claim does not allow percents that only live on a sibling claim", () => {
  const hold = claim({ id: "c-hold", text: "Median hold is 41%." });
  const result = groundDoctorDraftWithReason(
    draft({ answer: "Hold is 41% while browse is 4.2%.", claimIds: ["c-hold"] }),
    bundle({ claims: [browseCtr, hold] }),
  );
  assert.deepEqual(result, { ok: false, reason: "invented 4.2%" });
});

test("forecast language is refused before cleanup", () => {
  const result = groundDoctorDraftWithReason(
    draft({ answer: "This is not an audit score. Stay with packaging.", claimIds: ["c-browse"] }),
    bundle({ claims: [browseCtr] }),
  );
  assert.deepEqual(result, { ok: false, reason: "forecast language" });
});

test("extraPercents can back a figure that is not on the cited claims", () => {
  const result = groundDoctorDraftWithReason(
    draft({ answer: "Owned catalog hold is 38%.", claimIds: ["c-browse"] }),
    bundle({ claims: [browseCtr] }),
    new Set(["38"]),
  );
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.draft.answer, "Owned catalog hold is 38%.");
});

test("silence short-circuits; a disclaimer-only draft is empty after cleanup", () => {
  const silenced = groundDoctorDraftWithReason(draft({ answer: "anything 99%", silence: true, claimIds: ["c-browse"] }), bundle({ claims: [browseCtr] }));
  assert.deepEqual(silenced, { ok: true, draft: { answer: "", claimIds: [], silence: true } });
  const empty = groundDoctorDraftWithReason(
    draft({ answer: "(not a forecast)", claimIds: ["c-browse"] }),
    bundle({ claims: [browseCtr] }),
  );
  assert.deepEqual(empty, { ok: false, reason: "empty after cleanup" });
});

test("Memory off refuses channel-claim leaks and numbered browse/search CTR", () => {
  const leak = groundDoctorDraftWithReason(
    draft({ answer: "Browse CTR median is 4.2% on this channel." }),
    bundle({ memoryOn: false, claims: [browseCtr] }),
  );
  assert.deepEqual(leak, { ok: false, reason: "Memory off leak" });
  const ctr = groundDoctorDraftWithReason(
    draft({ answer: "Browse CTR still needs more Reach rows (n=3)." }),
    bundle({ memoryOn: false, claims: [browseCtr] }),
  );
  assert.deepEqual(ctr, { ok: false, reason: "Memory off CTR" });
});
