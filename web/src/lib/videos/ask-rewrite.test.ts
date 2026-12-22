import assert from "node:assert/strict";
import test from "node:test";
import {
  localEditRewrite,
  localKitRewrite,
  localPackRewrite,
  localResearchRewrite,
  emptyKitPack,
  emptyResearchPack,
} from "./ask-local.ts";
import { overlayPackVisuals, packRewriteFromLlmRaw } from "./ask-rewrite.ts";
import { resolveAskTarget, askScopeGuidance } from "./ask-target.ts";
import { jsonForAskPrompt } from "./ask-prompt-json.ts";

test("research tab always stays on research even for script-shaped prompts", () => {
  assert.deepEqual(resolveAskTarget("rewrite the script and cut the intro", { tab: "research" }), {
    kind: "research",
  });
  assert.deepEqual(resolveAskTarget("Add a counterpoint about latency", { tab: "research" }), {
    kind: "research",
  });
});

test("edit tab always stays on edit_plan and never rewrites spoken script", () => {
  assert.deepEqual(resolveAskTarget("rewrite the spoken script", { tab: "edit" }), { kind: "edit_plan" });
  assert.deepEqual(resolveAskTarget("Make this easier to shoot alone", { tab: "edit" }), {
    kind: "edit_plan",
  });
  assert.deepEqual(resolveAskTarget("Add a screen recording cue at 02:00", { tab: "edit" }), {
    kind: "edit_plan",
  });
});

test("kit tab always stays on kit", () => {
  assert.deepEqual(resolveAskTarget("make the hook more direct", { tab: "kit" }), { kind: "kit" });
  assert.deepEqual(resolveAskTarget("Add SEO tags for TypeScript", { tab: "kit" }), { kind: "kit" });
});

test("rescue video always stays on packaging", () => {
  assert.deepEqual(resolveAskTarget("rewrite the script", { videoKind: "rescue" }), { kind: "title" });
  assert.deepEqual(resolveAskTarget("cut the intro by 30%", { tab: "rescue", videoKind: "rescue" }), {
    kind: "title",
  });
});

test("script tab still classifies hook vs pack vs section", () => {
  assert.deepEqual(
    resolveAskTarget("cut the intro by 30% and make the hook more direct", { tab: "script" }),
    { kind: "hook" },
  );
  assert.deepEqual(resolveAskTarget("rewrite the whole script", { tab: "script" }), { kind: "pack" });
  assert.deepEqual(resolveAskTarget("rewrite talking points", { tab: "script" }), {
    kind: "section",
    idx: 2,
  });
});

test("thumbnail tab maps title/thumb prompts without silently editing Script", () => {
  assert.deepEqual(resolveAskTarget("less clickbait title", { tab: "thumbnail" }), { kind: "title" });
  assert.deepEqual(resolveAskTarget("simplify text overlay on thumbnail", { tab: "thumbnail" }), {
    kind: "thumbnail",
  });
  assert.equal(resolveAskTarget("rewrite the script", { tab: "thumbnail" }), null);
  assert.match(
    askScopeGuidance("rewrite the script", { tab: "thumbnail" }) ?? "",
    /would change Script/,
  );
});

test("locked sections keep spoken text during local pack rewrite", () => {
  const hook = "Keep this hook spoken line exactly as written for the lock test.";
  const next = localPackRewrite({
    prompt: "make this video more technical",
    topic: "Night shift overtime",
    title: "Night shift overtime",
    sections: [
      { idx: 0, talkingPoints: "open", fullScript: hook, locked: true },
      {
        idx: 1,
        talkingPoints: "body talking points for the walkthrough",
        fullScript: "Body spoken lines for the walkthrough stay long enough to rewrite.",
        locked: false,
      },
    ],
    packages: [{ slot: "a", title: "Night shift overtime", thumbSpecJson: {} }],
    moments: [],
  });
  assert.equal(next.sections[0]?.fullScript, hook);
  assert.notEqual(next.sections[1]?.fullScript, "Body spoken lines for the walkthrough stay long enough to rewrite.");
});

test("research rewrite appends a counterpoint without inventing a quote", () => {
  const pack = emptyResearchPack("latency");
  const next = localResearchRewrite(pack, "Add a counterpoint about latency");
  assert.equal(next.usefulMaterial.length, 1);
  assert.equal(next.usefulMaterial[0]?.type, "Counterpoint");
  assert.match(next.usefulMaterial[0]?.source ?? "", /verify/i);
});

test("edit rewrite for solo shooting annotates capture, not spoken lines", () => {
  const next = localEditRewrite(
    {
      rows: [
        {
          timeLabel: "00:00–00:20",
          beat: "Hook",
          speakRef: "→ Script · Hook",
          onScreen: "A-roll",
          capture: "Two-camera interview",
          resources: "",
          motionCue: "Punch-in",
        },
      ],
    },
    "Make this easier to shoot alone",
  );
  assert.match(next.rows[0]?.capture ?? "", /solo/i);
  assert.equal(next.rows[0]?.speakRef, "→ Script · Hook");
});

test("edit rewrite attaches a screen-recording cue at the matching timecode", () => {
  const next = localEditRewrite(
    {
      rows: [
        {
          timeLabel: "00:00–00:20",
          beat: "Hook",
          speakRef: "→ Script · Hook",
          onScreen: "A-roll",
          capture: "A-roll",
          resources: "",
          motionCue: "Hold",
        },
        {
          timeLabel: "02:00–03:10",
          beat: "Walkthrough",
          speakRef: "→ Script · Walkthrough",
          onScreen: "Code",
          capture: "A-roll",
          resources: "",
          motionCue: "Hold",
        },
      ],
    },
    "Add a screen recording cue at 02:00",
  );
  assert.match(next.rows[1]?.capture ?? "", /screen recording/i);
  assert.equal(next.rows[0]?.capture, "A-roll");
});

test("kit rewrite adds SEO tags without touching chapters", () => {
  const kit = { ...emptyKitPack("Latency"), chapters: "00:00 Hook", tags: ["perf"] };
  const next = localKitRewrite(kit, "Add SEO tags for TypeScript");
  assert.ok(next.tags.includes("typescript"));
  assert.equal(next.chapters, "00:00 Hook");
});

test("research tab title command is a scope mismatch, not a silent research rewrite", () => {
  assert.match(
    askScopeGuidance("Change the title to: Stop Doing Code Reviews", { tab: "research" }) ?? "",
    /would change Thumbnail/,
  );
  assert.equal(askScopeGuidance("Add a counterpoint about latency", { tab: "research" }), null);
});

test("jsonForAskPrompt slices arrays before stringify", () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: i, label: `row-${i}` }));
  const parsed = JSON.parse(jsonForAskPrompt(rows, 3)) as unknown[];
  assert.equal(parsed.length, 3);
  assert.equal((parsed[0] as { id: number }).id, 0);
});

const LOCKED_HOOK = "Keep this hook spoken line exactly as written for the lock test.";
const LLM_HOOK = "LLM tried to replace the locked hook with this spoken rewrite.";
const LLM_BODY = "LLM rewritten body spoken lines stay long enough to parse as a section.";
const LOCAL_THUMB = {
  promise: "Original local promise about overtime that stays distinctive.",
  composition: "16:9 graphic. Spec only; no generated file.",
  textOnThumb: "OVERTIME",
  genInstructions: "Render 16:9 for overtime. Spec only until image generation is enabled.",
  renderer: "keep-me",
};
const LLM_THUMB = {
  slot: "a" as const,
  promise: "LLM rewritten promise names the overtime mechanism on the thumbnail.",
  composition: "Close-up clock on the left, payoff text on the right, 16:9.",
  textOnThumb: "NAME THE COST",
  identity: "graphic_only" as const,
  genInstructions: "Diagram the overtime clock. Spec only; do not generate a file.",
};

function packRewriteInput() {
  return {
    prompt: "rewrite the whole script",
    topic: "Night shift overtime",
    title: "Night shift overtime",
    sections: [
      { idx: 0, title: "Hook", talkingPoints: "open hook points", fullScript: LOCKED_HOOK, locked: true },
      {
        idx: 1,
        title: "Walkthrough",
        talkingPoints: "body talking points for the walkthrough",
        fullScript: "Body spoken lines for the walkthrough stay long enough to rewrite.",
        locked: false,
      },
    ],
    packages: [{ slot: "a" as const, title: "Night shift overtime", thumbSpecJson: LOCAL_THUMB }],
    moments: [
      {
        id: "clip-1",
        title: "Desk overtime clock",
        prompt: "Film the overtime clock on the wall, no creator face.",
        clipSpecJson: { renderer: "keep-clip", facePolicy: "default_off" },
      },
    ],
  };
}

test("AT-12 LLM pack payload uses thumb/clip specs and preserves locked sections", () => {
  const input = packRewriteInput();
  const llm = packRewriteFromLlmRaw(
    {
      title: "Night shift overtime, named",
      sections: [
        { idx: 0, talkingPoints: "llm hook points that are long enough", fullScript: LLM_HOOK },
        { idx: 1, talkingPoints: "llm body talking points long enough", fullScript: LLM_BODY },
      ],
      thumbnails: [LLM_THUMB],
      clips: [
        {
          id: "clip-1",
          title: "LLM CLIP TITLE UNIQUE",
          prompt: "LLM clip prompt shows the overtime mechanism, not the vibe.",
        },
      ],
    },
    input,
  );
  assert.ok(llm);
  assert.equal(llm.sections[0]?.fullScript, LOCKED_HOOK);
  assert.equal(llm.sections[1]?.fullScript, LLM_BODY);
  assert.equal(llm.thumbnails?.[0]?.spec.textOnThumb, "NAME THE COST");
  assert.equal(llm.thumbnails?.[0]?.spec.promise, LLM_THUMB.promise);
  assert.equal(llm.thumbnails?.[0]?.spec.renderer, "keep-me");
  assert.equal(llm.clips?.[0]?.title, "LLM CLIP TITLE UNIQUE");
  assert.equal(llm.clips?.[0]?.spec.renderer, "keep-clip");

  const local = localPackRewrite(input);
  const visuals = overlayPackVisuals(local, llm);
  assert.equal(visuals.thumbnails[0]?.spec.textOnThumb, "NAME THE COST");
  assert.equal(visuals.clips[0]?.title, "LLM CLIP TITLE UNIQUE");
  assert.notEqual(visuals.thumbnails[0]?.spec.textOnThumb, local.thumbnails[0]?.spec.textOnThumb);
});

test("AT-12 omitted or invalid LLM thumb/clip fields fall back to the local rewrite", () => {
  const input = packRewriteInput();
  const local = localPackRewrite(input);
  const omitted = packRewriteFromLlmRaw(
    {
      title: "Night shift overtime, named",
      sections: [{ idx: 1, talkingPoints: "llm body talking points long enough", fullScript: LLM_BODY }],
    },
    input,
  );
  assert.ok(omitted);
  assert.equal(omitted.thumbnails, undefined);
  assert.equal(omitted.clips, undefined);
  assert.deepEqual(overlayPackVisuals(local, omitted).thumbnails, local.thumbnails);
  assert.deepEqual(overlayPackVisuals(local, omitted).clips, local.clips);

  const invalid = packRewriteFromLlmRaw(
    {
      title: "Night shift overtime, named",
      sections: [{ idx: 1, talkingPoints: "llm body talking points long enough", fullScript: LLM_BODY }],
      thumbnails: [{ slot: "a", promise: "too short" }],
      clips: [{ id: "clip-1", title: "x" }],
    },
    input,
  );
  assert.ok(invalid);
  assert.equal(invalid.thumbnails, undefined);
  assert.equal(invalid.clips, undefined);
  const visuals = overlayPackVisuals(local, invalid);
  assert.equal(visuals.thumbnails[0]?.spec.textOnThumb, local.thumbnails[0]?.spec.textOnThumb);
  assert.equal(visuals.clips[0]?.title, local.clips[0]?.title);
  assert.equal(visuals.thumbnails[0]?.spec.textOnThumb, "OVERTIME");
});
