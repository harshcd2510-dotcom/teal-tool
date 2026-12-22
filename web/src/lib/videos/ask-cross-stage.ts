import { ASK_TEAL_STAGE_LABEL } from "@/lib/ask-teal";
import {
  guidanceFor,
  intentFromPrompt,
  isAskApplyStage,
  stageForAskTarget,
  tabAllowsIntent,
  type AskApplyStage,
  type AskTarget,
  type AskTargetContext,
} from "./ask-target.ts";

export type AskCrossStageProposal = {
  fromStage: AskApplyStage;
  toStage: AskApplyStage;
  prompt: string;
  intent: AskTarget;
  message: string;
  openLabel: string;
  applyLabel: string;
};

export type AskTurnDecision =
  | { kind: "propose"; proposal: AskCrossStageProposal }
  | { kind: "act"; tab: string; appliedCrossStage: boolean }
  | { kind: "refuse"; reason: string };

const RESCUE_REFUSE =
  "Rescue Ask Teal stays on packaging. Script, Edit, and Kit stay closed.";
const APPLY_MISMATCH_REFUSE = "That change is not waiting to apply in this stage.";

function stageLabel(stage: AskApplyStage): string {
  return ASK_TEAL_STAGE_LABEL[stage] ?? `${stage.charAt(0).toUpperCase()}${stage.slice(1)}`;
}

function currentApplyStage(tab: string): AskApplyStage | null {
  const key = tab.toLowerCase();
  return isAskApplyStage(key) ? key : null;
}

export function proposalFromIntent(
  prompt: string,
  fromStage: AskApplyStage,
  intent: AskTarget,
): AskCrossStageProposal | null {
  const toStage = stageForAskTarget(intent);
  if (toStage === fromStage) return null;
  const label = stageLabel(toStage);
  return {
    fromStage,
    toStage,
    prompt: prompt.trim(),
    intent,
    message: guidanceFor(intent),
    openLabel: `Open ${label}`,
    applyLabel: `Apply in ${label}`,
  };
}

export function crossStageProposal(
  prompt: string,
  context: AskTargetContext = {},
): AskCrossStageProposal | null {
  const tab = String(context.tab ?? "").toLowerCase();
  const rescue = context.videoKind === "rescue" || tab === "rescue";
  if (rescue) return null;
  const fromStage = currentApplyStage(tab);
  if (!fromStage) return null;
  const intent = intentFromPrompt(prompt, context);
  if (!intent) return null;
  if (tabAllowsIntent(tab, intent, prompt)) return null;
  return proposalFromIntent(prompt, fromStage, intent);
}

export function decideAskTurn(input: {
  prompt: string;
  tab: string;
  videoKind?: string | null;
  applyStage?: string | null;
  sectionCount?: number;
}): AskTurnDecision {
  const prompt = input.prompt.trim();
  const tab = String(input.tab ?? "").trim().toLowerCase();
  const applyStage = String(input.applyStage ?? "").trim().toLowerCase();
  const rescue = input.videoKind === "rescue" || tab === "rescue";
  const context: AskTargetContext = {
    tab,
    videoKind: input.videoKind,
    sectionCount: input.sectionCount,
  };
  const proposal = crossStageProposal(prompt, context);

  if (applyStage) {
    if (rescue) return { kind: "refuse", reason: RESCUE_REFUSE };
    if (!proposal || proposal.toStage !== applyStage) {
      return { kind: "refuse", reason: APPLY_MISMATCH_REFUSE };
    }
    return { kind: "act", tab: proposal.toStage, appliedCrossStage: true };
  }

  if (proposal) return { kind: "propose", proposal };
  return { kind: "act", tab: tab || "workspace", appliedCrossStage: false };
}

export function askDraftQuery(prompt: string): string {
  return encodeURIComponent(prompt.trim().slice(0, 2000));
}

export function parseAskDraftParam(value: string | undefined | null): string {
  const text = String(value ?? "").trim();
  return text.slice(0, 2000);
}

export function proposalStateForVideo(
  proposal: AskCrossStageProposal,
  videoId: string,
): {
  fromStage: AskApplyStage;
  toStage: AskApplyStage;
  videoId: string;
  prompt: string;
  message: string;
  openHref: string;
  openLabel: string;
  applyLabel: string;
} {
  const ask = askDraftQuery(proposal.prompt);
  return {
    fromStage: proposal.fromStage,
    toStage: proposal.toStage,
    videoId,
    prompt: proposal.prompt,
    message: proposal.message,
    openHref: `/videos/${videoId}?tab=${proposal.toStage}&ask=${ask}`,
    openLabel: proposal.openLabel,
    applyLabel: proposal.applyLabel,
  };
}
