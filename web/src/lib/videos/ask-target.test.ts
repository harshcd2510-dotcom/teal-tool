import assert from "node:assert/strict";
import test from "node:test";
import {
  ASK_APPLY_STAGES,
  askScopeGuidance,
  guidanceFor,
  intentFromPrompt,
  isAskApplyStage,
  resolveAskTarget,
  stageForAskTarget,
  tabAllowsIntent,
} from "./ask-target.ts";

test("empty or whitespace prompts have no intent and no target", () => {
  assert.equal(intentFromPrompt(""), null);
  assert.equal(intentFromPrompt("   \n"), null);
  assert.equal(resolveAskTarget(""), null);
  assert.equal(resolveAskTarget(" \t "), null);
  assert.equal(askScopeGuidance("", { tab: "script" }), null);
  assert.equal(askScopeGuidance("   ", { tab: "thumbnail" }), null);
});

test("script tab: current-stage hook and numbered section stay on Script", () => {
  assert.deepEqual(intentFromPrompt("rewrite the hook"), { kind: "hook" });
  assert.deepEqual(resolveAskTarget("rewrite the hook", { tab: "script" }), { kind: "hook" });
  assert.deepEqual(resolveAskTarget("rewrite section 3", { tab: "script" }), {
    kind: "section",
    idx: 3,
  });
  assert.deepEqual(resolveAskTarget("rewrite section 0", { tab: "script" }), { kind: "hook" });
  assert.equal(tabAllowsIntent("script", { kind: "hook" }), true);
  assert.equal(tabAllowsIntent("script", { kind: "section", idx: 3 }), true);
  assert.equal(askScopeGuidance("rewrite the hook", { tab: "script" }), null);
});

test("script tab: rewrite the script is a same-stage pack, not a silent other-stage write", () => {
  assert.deepEqual(intentFromPrompt("rewrite the script"), { kind: "pack" });
  assert.deepEqual(resolveAskTarget("rewrite the script", { tab: "script" }), { kind: "pack" });
  assert.equal(tabAllowsIntent("script", { kind: "pack" }), true);
  assert.equal(stageForAskTarget({ kind: "pack" }), "script");
});

test("thumbnail tab: vague and packaging prompts stay on title; thumb wording stays on thumbnail", () => {
  assert.deepEqual(resolveAskTarget("add more contrast", { tab: "thumbnail" }), { kind: "title" });
  assert.deepEqual(resolveAskTarget("make the package calmer", { tab: "thumbnail" }), {
    kind: "title",
  });
  assert.deepEqual(resolveAskTarget("punchier thumbnail contrast", { tab: "thumbnail" }), {
    kind: "thumbnail",
  });
  assert.equal(tabAllowsIntent("thumbnail", { kind: "title" }), true);
  assert.equal(tabAllowsIntent("thumbnail", { kind: "thumbnail" }), true);
  assert.equal(askScopeGuidance("add more contrast", { tab: "thumbnail" }), null);
});

test("other-stage: Script title/kit wording is classified but not allowed on Script", () => {
  assert.deepEqual(intentFromPrompt("less clickbait title"), { kind: "title" });
  assert.deepEqual(resolveAskTarget("less clickbait title", { tab: "script" }), { kind: "title" });
  assert.equal(tabAllowsIntent("script", { kind: "title" }), false);
  assert.equal(
    askScopeGuidance("less clickbait title", { tab: "script" }),
    "Ask Teal can read the whole Video. This would change Thumbnail.",
  );

  assert.deepEqual(intentFromPrompt("add chapters for the publish kit"), { kind: "kit" });
  assert.deepEqual(resolveAskTarget("add chapters for the publish kit", { tab: "script" }), {
    kind: "kit",
  });
  assert.equal(tabAllowsIntent("script", { kind: "kit" }), false);
  assert.equal(
    askScopeGuidance("add chapters for the publish kit", { tab: "script" }),
    "Ask Teal can read the whole Video. This would change Kit.",
  );
});

test("other-stage: locked Research/Edit tabs swallow mutation; intent still names Script/Kit", () => {
  assert.deepEqual(intentFromPrompt("cut the hook"), { kind: "hook" });
  assert.deepEqual(resolveAskTarget("cut the hook", { tab: "research" }), { kind: "research" });
  assert.equal(tabAllowsIntent("research", { kind: "hook" }), false);
  assert.equal(
    askScopeGuidance("cut the hook", { tab: "research" }),
    "Ask Teal can read the whole Video. This would change Script.",
  );

  assert.deepEqual(intentFromPrompt("add seo tags"), { kind: "kit" });
  assert.deepEqual(resolveAskTarget("add seo tags", { tab: "edit" }), { kind: "edit_plan" });
  assert.equal(tabAllowsIntent("edit", { kind: "kit" }), false);
  assert.equal(
    askScopeGuidance("add seo tags", { tab: "edit" }),
    "Ask Teal can read the whole Video. This would change Kit.",
  );
});

test("ambiguous prompts: no keywords means no intent; Thumbnail still defaults to title", () => {
  assert.equal(intentFromPrompt("make it punchier"), null);
  assert.equal(resolveAskTarget("make it punchier"), null);
  assert.equal(resolveAskTarget("make it punchier", { tab: "script" }), null);
  assert.deepEqual(resolveAskTarget("make it punchier", { tab: "thumbnail" }), { kind: "title" });
  assert.equal(askScopeGuidance("make it punchier", { tab: "thumbnail" }), null);
  assert.equal(askScopeGuidance("make it punchier", { tab: "script" }), null);
});

test("section numbers respect sectionCount caps; talking points uses min(2, maxSection)", () => {
  assert.deepEqual(intentFromPrompt("section 8"), { kind: "section", idx: 8 });
  assert.equal(intentFromPrompt("section 9"), null);
  assert.deepEqual(intentFromPrompt("section 12", { sectionCount: 20 }), {
    kind: "section",
    idx: 12,
  });
  assert.equal(intentFromPrompt("section 13", { sectionCount: 20 }), null);
  assert.equal(intentFromPrompt("section 4", { sectionCount: 3 }), null);
  assert.deepEqual(intentFromPrompt("rewrite talking points", { sectionCount: 1 }), {
    kind: "section",
    idx: 1,
  });
  assert.deepEqual(resolveAskTarget("make section 2 more technical", { tab: "script" }), {
    kind: "section",
    idx: 2,
  });
});

test("more technical without a section number is pack; Thumbnail refuses to resolve it", () => {
  assert.deepEqual(intentFromPrompt("more technical"), { kind: "pack" });
  assert.deepEqual(intentFromPrompt("less technical"), { kind: "pack" });
  assert.equal(resolveAskTarget("more technical", { tab: "thumbnail" }), null);
  assert.equal(tabAllowsIntent("thumbnail", { kind: "pack" }), false);
  assert.equal(
    askScopeGuidance("more technical", { tab: "thumbnail" }),
    "Ask Teal can read the whole Video. This would change Script.",
  );
});

test("Rescue: intent still names Script, but resolve stays packaging and guidance stays silent", () => {
  assert.deepEqual(intentFromPrompt("rewrite the script", { videoKind: "rescue" }), {
    kind: "pack",
  });
  assert.deepEqual(resolveAskTarget("rewrite the hook", { videoKind: "rescue" }), {
    kind: "title",
  });
  assert.deepEqual(resolveAskTarget("make this video", { videoKind: "rescue" }), {
    kind: "pack",
  });
  assert.deepEqual(resolveAskTarget("rewrite the entire cut", { tab: "rescue" }), {
    kind: "pack",
  });
  assert.equal(askScopeGuidance("rewrite the script", { videoKind: "rescue" }), null);
  assert.equal(askScopeGuidance("cut the hook", { tab: "rescue" }), null);
});

test("workspace and unknown tabs do not emit scope guidance", () => {
  assert.deepEqual(intentFromPrompt("add evidence about latency"), { kind: "research" });
  assert.deepEqual(resolveAskTarget("add evidence about latency"), { kind: "research" });
  assert.equal(askScopeGuidance("add evidence about latency", { tab: "workspace" }), null);
  assert.equal(askScopeGuidance("rewrite the hook", { tab: "film" }), null);
  assert.equal(tabAllowsIntent("workspace", { kind: "hook" }), true);
});

test("stage mapping and apply-stage allowlist match the target kinds", () => {
  assert.deepEqual([...ASK_APPLY_STAGES], ["research", "thumbnail", "script", "edit", "kit"]);
  assert.equal(isAskApplyStage("script"), true);
  assert.equal(isAskApplyStage("rescue"), false);
  assert.equal(isAskApplyStage("workspace"), false);
  assert.equal(stageForAskTarget({ kind: "research" }), "research");
  assert.equal(stageForAskTarget({ kind: "title" }), "thumbnail");
  assert.equal(stageForAskTarget({ kind: "thumbnail" }), "thumbnail");
  assert.equal(stageForAskTarget({ kind: "edit_plan" }), "edit");
  assert.equal(stageForAskTarget({ kind: "kit" }), "kit");
  assert.equal(stageForAskTarget({ kind: "hook" }), "script");
  assert.equal(stageForAskTarget({ kind: "section", idx: 2 }), "script");
  assert.equal(stageForAskTarget({ kind: "pack" }), "script");
  assert.equal(
    guidanceFor({ kind: "edit_plan" }),
    "Ask Teal can read the whole Video. This would change Edit.",
  );
  assert.equal(tabAllowsIntent("kit", { kind: "kit" }), true);
  assert.equal(tabAllowsIntent("kit", { kind: "hook" }), false);
  assert.equal(tabAllowsIntent("research", { kind: "research" }), true);
  assert.equal(tabAllowsIntent("edit", { kind: "edit_plan" }), true);
});
