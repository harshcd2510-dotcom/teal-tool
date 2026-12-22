import { MIN_LESSON_EVIDENCE, MIN_VIDEO_IMPRESSIONS } from "./thresholds.ts";

export type OutcomeJudgment =
  | { status: "silence"; reason: string }
  | { status: "observation"; text: string; causal: false }
  | { status: "hypothesis"; text: string; causal: false }
  | { status: "lesson"; text: string; causal: boolean; confidence: "medium" | "high" }
  | { status: "revoke"; text: string };

export type InterventionStageRow = {
  stage: string | null | undefined;
  actor: string | null | undefined;
};

/**
 * Recommend → choose needs a choice the creator made. Produce's automatic default is written as a
 * system "chose" row; it is not a creator preference and never counts here.
 */
export function hasRecommendChooseLoop(rows: InterventionStageRow[]): boolean {
  const recommended = rows.some((row) => row.stage === "recommended");
  const creatorChose = rows.some((row) => row.stage === "chose" && row.actor === "user");
  return recommended && creatorChose;
}

export function judgePublishedOutcome(input: {
  comparableN: number;
  impressions: number;
  thisHold: number | null;
  baselineHold: number | null;
  thisBrowseCtr: number | null;
  baselineBrowseCtr: number | null;
  previousJudgment?: OutcomeJudgment["status"];
  hadRecommendChoose?: boolean;
  /** This Video's lesson was revoked before. Revoke is sticky: hold rising again never re-applies it. */
  revoked?: boolean;
}): OutcomeJudgment {
  const hasPackaging = input.impressions >= MIN_VIDEO_IMPRESSIONS && input.thisBrowseCtr != null;
  const hasContent = input.thisHold != null;
  if (!hasPackaging && !hasContent) {
    return { status: "silence", reason: "no eligible packaging or content facts" };
  }

  if (input.comparableN < MIN_LESSON_EVIDENCE) {
    const parts = [
      hasContent ? `this video hold ${Math.round(input.thisHold!)}%` : null,
      hasPackaging ? `this video browse CTR stored after ${input.impressions} impressions` : null,
      `comparable n=${input.comparableN}`,
    ].filter(Boolean);
    return {
      status: "observation",
      causal: false,
      text: `${parts.join(" · ")}. Not enough comparable videos to treat this as a channel lesson. Not causation.`,
    };
  }

  if (hasContent && input.baselineHold != null) {
    const delta = input.thisHold! - input.baselineHold;
    if (input.previousJudgment === "lesson" && delta < 0) {
      return {
        status: "revoke",
        text: `Hold ${Math.round(input.thisHold!)}% is below baseline ${Math.round(input.baselineHold)}%. Previous hypothesis is not supported. Revoke applied lesson.`,
      };
    }
    if (delta > 0) {
      const text = `Hold ${Math.round(input.thisHold!)}% is above same-format catalog baseline ${Math.round(input.baselineHold)}% (n=${input.comparableN}). Correlation only — do not claim the title caused this.`;
      if (input.revoked) {
        return {
          status: "hypothesis",
          causal: false,
          text: `${text} This lesson was revoked earlier, so it stays off.`,
        };
      }
      if (input.hadRecommendChoose) {
        return {
          status: "lesson",
          causal: false,
          confidence: "medium",
          text,
        };
      }
      return {
        status: "hypothesis",
        causal: false,
        text: `${text} No recommend→choose chain on this Video, so this stays a hypothesis.`,
      };
    }
  }

  if (hasPackaging && input.baselineBrowseCtr != null) {
    return {
      status: "observation",
      causal: false,
      text: `Packaging CTR is stored against a same-format baseline with n=${input.comparableN}. Cite Reach in words. Do not claim lift or that packaging caused retention.`,
    };
  }

  return {
    status: "observation",
    causal: false,
    text: "Outcome facts stored. Sample is not enough for a causal lesson.",
  };
}

export function mayApplyAsChannelLesson(judgment: OutcomeJudgment): boolean {
  return judgment.status === "lesson" && judgment.causal === false;
}
