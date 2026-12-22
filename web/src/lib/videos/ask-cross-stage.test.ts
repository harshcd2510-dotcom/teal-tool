import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  crossStageProposal,
  decideAskTurn,
  proposalFromIntent,
  proposalStateForVideo,
} from "./ask-cross-stage.ts";
import {
  applyStageClaim,
  applyStageReady,
  queuedProduceProgress,
  stageReadyForAsk,
} from "./produce-progress.ts";
import { resolveAskTarget, tabAllowsIntent } from "./ask-target.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

test("AB1 Thumbnail rewrite-the-hook proposes Open Script and Apply in Script", () => {
  const proposal = crossStageProposal("rewrite the hook", { tab: "thumbnail" });
  assert.ok(proposal);
  assert.equal(proposal.toStage, "script");
  assert.equal(proposal.openLabel, "Open Script");
  assert.equal(proposal.applyLabel, "Apply in Script");
  assert.match(proposal.message, /would change Script/);
  assert.equal(resolveAskTarget("rewrite the hook", { tab: "thumbnail" }), null);
  assert.equal(tabAllowsIntent("thumbnail", { kind: "hook" }, "rewrite the hook"), false);
});

test("AB3 no Apply click is propose, not act", () => {
  const decision = decideAskTurn({ prompt: "rewrite the hook", tab: "thumbnail" });
  assert.equal(decision.kind, "propose");
  if (decision.kind !== "propose") return;
  assert.equal(decision.proposal.toStage, "script");
});

test("AB2 Apply in Script is the only mutate path from Thumbnail hook prompt", () => {
  const decision = decideAskTurn({
    prompt: "rewrite the hook",
    tab: "thumbnail",
    applyStage: "script",
  });
  assert.deepEqual(decision, { kind: "act", tab: "script", appliedCrossStage: true });
});

test("AB4 Script title prompt proposes Thumbnail and does not act", () => {
  const decision = decideAskTurn({ prompt: "less clickbait title", tab: "script" });
  assert.equal(decision.kind, "propose");
  if (decision.kind !== "propose") return;
  assert.equal(decision.proposal.toStage, "thumbnail");
  assert.equal(decision.proposal.openLabel, "Open Thumbnail");
  assert.equal(decision.proposal.applyLabel, "Apply in Thumbnail");
});

test("AB5 Research title command proposes Thumbnail", () => {
  const decision = decideAskTurn({
    prompt: "Change the title to: Stop Doing Code Reviews",
    tab: "research",
  });
  assert.equal(decision.kind, "propose");
  if (decision.kind !== "propose") return;
  assert.equal(decision.proposal.toStage, "thumbnail");
});

test("AB6 Rescue rewrite-the-script stays packaging and never proposes Script", () => {
  assert.equal(crossStageProposal("rewrite the script", { tab: "rescue", videoKind: "rescue" }), null);
  const decision = decideAskTurn({
    prompt: "rewrite the script",
    tab: "rescue",
    videoKind: "rescue",
    applyStage: "script",
  });
  assert.equal(decision.kind, "refuse");
  if (decision.kind !== "refuse") return;
  assert.match(decision.reason, /packaging/i);
  assert.deepEqual(resolveAskTarget("rewrite the script", { videoKind: "rescue" }), { kind: "title" });
});

test("AB7 forged applyStage that does not match intent is refused", () => {
  const decision = decideAskTurn({
    prompt: "rewrite the hook",
    tab: "thumbnail",
    applyStage: "kit",
  });
  assert.equal(decision.kind, "refuse");
  const sameStage = decideAskTurn({
    prompt: "less clickbait title",
    tab: "thumbnail",
    applyStage: "script",
  });
  assert.equal(sameStage.kind, "refuse");
});

test("AB11 pack-shaped more-technical on Thumbnail proposes Script and does not resolve pack", () => {
  const decision = decideAskTurn({ prompt: "make this video more technical", tab: "thumbnail" });
  assert.equal(decision.kind, "propose");
  if (decision.kind !== "propose") return;
  assert.equal(decision.proposal.toStage, "script");
  assert.equal(resolveAskTarget("make this video more technical", { tab: "thumbnail" }), null);
});

test("AB10 classified other-stage intent becomes a proposal, not a silent write", () => {
  const proposal = proposalFromIntent("make the opening more tense", "thumbnail", { kind: "hook" });
  assert.ok(proposal);
  assert.equal(proposal.toStage, "script");
  assert.equal(proposal.openLabel, "Open Script");
  assert.equal(tabAllowsIntent("thumbnail", { kind: "hook" }, "make the opening more tense"), false);
});

test("AB12 Open href points at the target stage and does not imply apply", () => {
  const proposal = crossStageProposal("rewrite the hook", { tab: "thumbnail" });
  assert.ok(proposal);
  const state = proposalStateForVideo(proposal, "video-1");
  assert.equal(state.openHref, `/videos/video-1?tab=script&ask=${encodeURIComponent("rewrite the hook")}`);
  assert.equal(state.applyLabel, "Apply in Script");
});

test("AB8 Apply in Script is blocked while Script is still building", () => {
  const decision = decideAskTurn({
    prompt: "rewrite the hook",
    tab: "thumbnail",
    applyStage: "script",
  });
  assert.equal(decision.kind, "act");
  if (decision.kind !== "act") return;
  let progress = queuedProduceProgress("run-1");
  progress = applyStageReady(applyStageClaim(progress, "research"), "research");
  progress = applyStageReady(applyStageClaim(progress, "thumbnail"), "thumbnail");
  assert.equal(stageReadyForAsk(progress, "thumbnail"), true);
  assert.equal(stageReadyForAsk(progress, decision.tab), false);
});

test("AB13 Rescue Ask is ready even when Produce stages are unhydrated", () => {
  const progress = queuedProduceProgress("unhydrated");
  const decision = decideAskTurn({
    prompt: "less clickbait title",
    tab: "rescue",
    videoKind: "rescue",
  });
  assert.deepEqual(decision, { kind: "act", tab: "rescue", appliedCrossStage: false });
  assert.equal(stageReadyForAsk(progress, "rescue", "rescue"), true);
  assert.equal(stageReadyForAsk(progress, "script"), false);
});

test("AB9 Home composer is not Ask Teal", () => {
  const composer = fs.readFileSync(path.join(here, "../../components/desk-composer.tsx"), "utf8");
  const home = fs.readFileSync(path.join(here, "../../app/page.tsx"), "utf8");
  assert.doesNotMatch(composer, /Ask Teal|askTealLabel|AskPanel/);
  assert.doesNotMatch(home, /Ask Teal|askTealLabel|AskPanel/);
});

test("Edit spoken-script prompt proposes Script", () => {
  const decision = decideAskTurn({ prompt: "rewrite the spoken script", tab: "edit" });
  assert.equal(decision.kind, "propose");
  if (decision.kind !== "propose") return;
  assert.equal(decision.proposal.toStage, "script");
});
