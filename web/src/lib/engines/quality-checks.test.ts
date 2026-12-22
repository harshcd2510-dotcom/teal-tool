import assert from "node:assert/strict";
import test from "node:test";
import {
  digestKeyPoints,
  kitIssues,
  packageIssues,
  researchIssues,
  scriptIssues,
  thumbnailIssues,
  titleRepeatIssues,
  titlesRepeatingThumbText,
} from "./quality-checks.ts";
import type { PackageDraft } from "./types.ts";

const pkg = (slot: PackageDraft["slot"], job: PackageDraft["job"], title: string): PackageDraft => ({ slot, job, title, why: "why it works here", recommended: slot === "a" });

test("titles: long, duplicate and prompt-echo titles are flagged; distinct short titles pass", () => {
  const good = [
    pkg("a", "browse", "I tried cold showers for 30 days"),
    pkg("b", "search", "Cold shower benefits: what the research says"),
    pkg("c", "returning", "Why cold showers stopped working for me"),
  ];
  assert.deepEqual(packageIssues(good, "cold showers"), []);
  const bad = [
    pkg("a", "browse", "Cold shower benefits explained"),
    pkg("b", "search", "Cold shower benefits explained simply"),
    pkg("c", "returning", "Everything you ever wanted to know about cold showers and why they might change your mornings"),
  ];
  const issues = packageIssues(bad, "everything you ever wanted to know about cold showers");
  assert.ok(issues.some((issue) => /title c is \d+ characters/.test(issue)));
  assert.ok(issues.some((issue) => /titles a and b say almost the same thing/.test(issue)));
  assert.ok(packageIssues([pkg("a", "browse", "Cold showers")], "cold   showers!").some((issue) => /only repeats/.test(issue)));
});

test("thumbnail text: too long or the same on two slots", () => {
  assert.deepEqual(
    thumbnailIssues([
      { slot: "a", textOnThumb: "DAY 30" },
      { slot: "b", textOnThumb: "WORTH IT?" },
      { slot: "c", textOnThumb: "I QUIT" },
    ]),
    [],
  );
  const issues = thumbnailIssues([
    { slot: "a", textOnThumb: "this is far too long to read on a phone" },
    { slot: "b", textOnThumb: "Cold shower benefits" },
    { slot: "c", textOnThumb: "Cold Shower Benefits!" },
  ]);
  assert.ok(issues.some((issue) => /textOnThumb a .* too long/.test(issue)));
  assert.ok(issues.some((issue) => /textOnThumb b and c are the same/.test(issue)));
});

test("a title may repeat its thumbnail text once; two or more titles get rewritten", () => {
  const packages = [
    { slot: "a" as const, title: "I tried cold showers for 30 days" },
    { slot: "b" as const, title: "Cold shower benefits nobody tells you" },
    { slot: "c" as const, title: "Why it stopped working" },
  ];
  const once = [
    { slot: "a" as const, textOnThumb: "COLD SHOWERS 30 DAYS" },
    { slot: "b" as const, textOnThumb: "NOBODY SAYS THIS" },
    { slot: "c" as const, textOnThumb: "I QUIT" },
  ];
  assert.deepEqual(titlesRepeatingThumbText(packages, once), ["a"]);
  assert.deepEqual(titleRepeatIssues(packages, once), []);
  const twice = [once[0]!, { slot: "b" as const, textOnThumb: "COLD SHOWER BENEFITS" }, once[2]!];
  const issues = titleRepeatIssues(packages, twice);
  assert.equal(issues.length, 2);
  assert.match(issues[0]!, /title a repeats its thumbnail text \("COLD SHOWERS 30 DAYS"\)/);
  assert.match(issues[1]!, /title b repeats its thumbnail text/);
});

const research = `Promise: Know if cold showers are worth it\n\nKey points, in order:\n1. Cold exposure raises alertness through noradrenaline\n2. Recovery benefits for athletes are mixed\n3. Start with thirty seconds at the end of a warm shower\n\nBackground:\nSome text`;

test("Research key points are read from the digest", () => {
  assert.equal(digestKeyPoints(research).length, 3);
  assert.deepEqual(digestKeyPoints("no list here"), []);
});

test("script: length off target, stage directions, greeting hooks and skipped key points", () => {
  const sections = [
    { idx: 0, fullScript: "Hey guys, welcome back to the channel. Today cold showers." },
    { idx: 1, fullScript: "[B-roll: shower] Cold water feels awful at first." },
  ];
  const issues = scriptIssues(sections, { targetWordCount: 900, research });
  assert.ok(issues.some((issue) => /spoken words; the target is about 900/.test(issue)));
  assert.ok(issues.some((issue) => /section 1 fullScript has camera/.test(issue)));
  assert.ok(issues.some((issue) => /hook opens with a greeting/.test(issue)));
  assert.ok(issues.some((issue) => /skips these Research key points/.test(issue)));

  const good = [
    { idx: 0, fullScript: "Thirty days of cold showers did something I did not expect to my mornings." },
    { idx: 1, fullScript: "The alertness is real: cold exposure spikes noradrenaline. For athletes the recovery story is mixed. Start with thirty seconds at the end of a warm shower." },
  ];
  assert.deepEqual(scriptIssues(good, { targetWordCount: null, research }), []);
});

test("script coverage is skipped for a script written in Devanagari", () => {
  const hindi = [{ idx: 0, fullScript: "ठंडे पानी से नहाना सुबह को बदल देता है और यह सच में काम करता है" }];
  assert.deepEqual(scriptIssues(hindi, { research }), []);
});

test("research: prompt echo, too few key points and an empty summary", () => {
  const issues = researchIssues({ promise: "Cold showers!", keyPoints: ["one"], summary: [] }, "cold showers");
  assert.equal(issues.length, 3);
  assert.deepEqual(researchIssues({ promise: "Know if they are worth it", keyPoints: ["a", "b", "c"], summary: ["x"] }, "cold showers"), []);
});

test("kit: description opening with the title, generic and too few tags", () => {
  const issues = kitIssues({ description: "Cold shower benefits\n\nMore here", tags: ["youtube", "cold shower", "video"] }, "Cold shower benefits");
  assert.ok(issues.some((issue) => /opens with the title/.test(issue)));
  assert.ok(issues.some((issue) => /drop generic tags \(youtube, video\)/.test(issue)));
  assert.ok(issues.some((issue) => /at least 8 distinct/.test(issue)));
});
