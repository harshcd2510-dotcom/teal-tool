import { formatIntelligenceForEngine } from "../intelligence/assemble.ts";
import { recommendRescue } from "../intelligence/recommend.ts";
import type { IntelligenceBundle, IntelligenceClaim } from "../intelligence/types.ts";
import { classifyDoctorQuestion, questionWantsCtr, questionWantsHold } from "./classify.ts";
import {
  ASK_TEMPLATE_INTRO,
  ASK_THIN_INTRO,
  AUDIT_REFUSE,
  COMPARE_REFUSE,
  connectCopy,
  CRAFT_NOT_CHANNEL,
  DOCTOR_FOLLOW_UP,
  DOCTOR_PROMPT_MAX,
  LOOKUP_PREFIX,
  MEMORY_OFF_CHANNEL,
  SILENCE_CTR,
  SILENCE_GENERIC,
  SILENCE_MIXED_FORMAT,
  SILENCE_RESCUE,
  SWEEP_REFUSE,
} from "./copy.ts";
import { briefPercentFigures, channelBrief } from "./channel-brief.ts";
import { groundDoctorDraftWithReason, percentFigures } from "./sanitize.ts";
import { bullets, CRAFT_MOVES, nextMoves, speakClaim, speakThinFormats, stripGuardrails } from "./speak.ts";
import type { DoctorAnswerInput, DoctorTurn } from "./types.ts";

function turn(
  partial: Omit<DoctorTurn, "usedLlm"> & { usedLlm?: boolean },
): DoctorTurn {
  return { usedLlm: false, ...partial };
}

function silence(answer: string, claimIds: string[] = []): DoctorTurn {
  return turn({ class: "silence", answer, claimIds, silence: true });
}

function eligibleClaims(bundle: IntelligenceBundle): IntelligenceClaim[] {
  return bundle.claims.filter((claim) => claim.kind !== "unknown");
}

function channelClaims(bundle: IntelligenceBundle): IntelligenceClaim[] {
  return eligibleClaims(bundle).filter((claim) => claim.scope === "channel");
}

function craftClaims(bundle: IntelligenceBundle): IntelligenceClaim[] {
  const craft = eligibleClaims(bundle).filter(
    (claim) => claim.scope === "global" && claim.freshness === "current_help",
  );
  const preferred = [
    "craft:packaging",
    "craft:ctr-is-packaging",
    "craft:retention-is-content",
    "craft:hook-delivers-promise",
    "craft:appeal-engagement-satisfaction",
  ];
  const ranked = [...craft].sort((a, b) => {
    const ai = preferred.indexOf(a.id);
    const bi = preferred.indexOf(b.id);
    return (ai === -1 ? preferred.length : ai) - (bi === -1 ? preferred.length : bi);
  });
  return ranked;
}

function ctrUnknowns(bundle: IntelligenceBundle): IntelligenceClaim[] {
  return bundle.unknowns.filter(
    (claim) => claim.topic === "packaging" && /ctr/i.test(`${claim.id} ${claim.text}`),
  );
}

function holdUnknowns(bundle: IntelligenceBundle): IntelligenceClaim[] {
  return bundle.unknowns.filter(
    (claim) => claim.topic === "content" && /hold/i.test(`${claim.id} ${claim.text}`),
  );
}

function mixedFormatUnknown(bundle: IntelligenceBundle): IntelligenceClaim | undefined {
  return bundle.unknowns.find((claim) => claim.id === "channel:ctr-mixed" || claim.id === "channel:format-split")
    ?? bundle.claims.find((claim) => claim.id === "channel:format-split");
}

function eligibleCtrClaims(bundle: IntelligenceBundle): IntelligenceClaim[] {
  return channelClaims(bundle).filter((claim) => claim.topic === "packaging" && /ctr/i.test(claim.text));
}

function eligibleHoldClaims(bundle: IntelligenceBundle): IntelligenceClaim[] {
  return channelClaims(bundle).filter((claim) => claim.topic === "content" && /hold/i.test(`${claim.id} ${claim.text}`));
}

function lookupHits(bundle: IntelligenceBundle, question: string): IntelligenceClaim[] {
  const channel = channelClaims(bundle);
  if (questionWantsCtr(question)) return eligibleCtrClaims(bundle);
  if (questionWantsHold(question)) return eligibleHoldClaims(bundle);
  const catalog = channel.filter((claim) => claim.id === "channel:catalog-n");
  if (/\b(how many videos|catalog)\b/i.test(question) && catalog.length > 0) return catalog;
  if (channel.length > 0 && /\bwhat(?:'|’)s my\b/i.test(question)) {
    const named = [
      ...eligibleCtrClaims(bundle),
      ...eligibleHoldClaims(bundle),
      ...catalog,
    ];
    return named.length > 0 ? named : [];
  }
  return [];
}

function spokenLines(claims: IntelligenceClaim[]): string[] {
  return claims.map(speakClaim).filter((line): line is string => Boolean(line));
}

function formatClaimList(claims: IntelligenceClaim[], intro: string): string {
  const lines = spokenLines(claims);
  return lines.length > 0 ? `${intro}\n\n${bullets(lines)}` : intro;
}

function templateAsk(bundle: IntelligenceBundle): DoctorTurn {
  const channel = channelClaims(bundle);
  if (channel.length === 0) {
    return craftOnlyAnswer(bundle, ASK_THIN_INTRO);
  }
  const lines = spokenLines(channel);
  const thin = speakThinFormats(bundle);
  const craft = craftClaims(bundle).slice(0, 2);
  const parts = [ASK_TEMPLATE_INTRO];
  if (lines.length > 0) parts.push(`**What the numbers say**\n${bullets(lines)}`);
  parts.push(`${CRAFT_NOT_CHANNEL}\n${bullets(nextMoves(bundle))}`);
  if (thin) parts.push(thin);
  parts.push(DOCTOR_FOLLOW_UP);
  return turn({
    class: "ask",
    answer: parts.join("\n\n"),
    claimIds: [...channel, ...craft].map((claim) => claim.id),
    silence: false,
  });
}

function craftOnlyAnswer(bundle: IntelligenceBundle, prefix: string): DoctorTurn {
  const craft = craftClaims(bundle).slice(0, 3);
  return turn({
    class: "ask",
    answer: `${prefix}\n\n${bullets(CRAFT_MOVES)}\n\n${DOCTOR_FOLLOW_UP}`,
    claimIds: craft.map((claim) => claim.id),
    silence: false,
  });
}

function memoryOffAnswer(bundle: IntelligenceBundle): DoctorTurn {
  return craftOnlyAnswer(bundle, MEMORY_OFF_CHANNEL);
}

async function maybeLlmAsk(input: DoctorAnswerInput, fallback: DoctorTurn): Promise<DoctorTurn> {
  if (!input.completeAsk) return fallback;
  try {
    const own = input.publicBrief
      ? input.publicBrief
      : input.memoryOn
        ? channelBrief({ channelTitle: input.channelTitle, catalog: input.catalog }) ?? undefined
        : undefined;
    const brief = [own, input.contextBrief, input.attachmentBrief].filter(Boolean).join("\n\n") || undefined;
    const draft = await input.completeAsk({
      question: input.question,
      bundle: input.bundle,
      history: input.history,
      identity: input.identity,
      channelBrief: brief,
    });
    if (!draft) return { ...fallback, model: "template (no model reply)" };
    const allowed = new Set<string>(
      input.publicBrief
        ? percentFigures(input.publicBrief)
        : input.memoryOn
          ? briefPercentFigures(input.catalog)
          : [],
    );
    // Figures from the creator's own attached files may be quoted back.
    for (const figure of percentFigures(input.attachmentBrief ?? "")) allowed.add(figure);
    const grounded = groundDoctorDraftWithReason(draft, input.bundle, allowed);
    if (!grounded.ok) return { ...fallback, model: `template (reply refused: ${grounded.reason})` };
    if (grounded.draft.silence) return fallback;
    return turn({
      class: "ask",
      answer: grounded.draft.answer,
      claimIds: grounded.draft.claimIds.length > 0 ? grounded.draft.claimIds : fallback.claimIds,
      silence: false,
      usedLlm: true,
    });
  } catch {
    return { ...fallback, model: "template (model error)" };
  }
}

/**
 * Not connected, but My channels has a channel with a public profile: talk about that channel from
 * public data. CTR, retention, impressions and Rescue need private analytics, said plainly, never estimated.
 */
async function answerFromPublicProfile(input: DoctorAnswerInput, question: string): Promise<DoctorTurn> {
  const asConnected = classifyDoctorQuestion(question, { hasChannel: true });
  if (asConnected === "sweep_refuse") return turn({ class: "sweep_refuse", answer: SWEEP_REFUSE, claimIds: [], silence: false });
  if (asConnected === "compare_refuse") return turn({ class: "compare_refuse", answer: COMPARE_REFUSE, claimIds: [], silence: false });
  if (asConnected === "audit_refuse") return turn({ class: "audit_refuse", answer: AUDIT_REFUSE, claimIds: [], silence: false });
  const wantsPrivate =
    asConnected === "rescue" ||
    /\b(ctr|click[- ]?through|impressions?|retention|hold|watch ?time|avg(?:erage)? view(?:ed)?|audience retention)\b/i.test(question);
  if (wantsPrivate) return turn({ class: "connect", answer: connectCopy().publicNeedsPrivate, claimIds: [], silence: false });
  return maybeLlmAsk(input, craftOnlyAnswer(input.bundle, connectCopy().publicIntro));
}

export function trimDoctorQuestion(question: string): string {
  return question.trim().slice(0, DOCTOR_PROMPT_MAX);
}

export async function answerDoctorQuestion(input: DoctorAnswerInput): Promise<DoctorTurn> {
  const question = trimDoctorQuestion(input.question);
  const classified = classifyDoctorQuestion(question, { hasChannel: input.hasChannel });

  if (classified === "connect" && input.publicBrief) return answerFromPublicProfile(input, question);
  if (classified === "connect") {
    return turn({ class: "connect", answer: connectCopy().connect, claimIds: [], silence: false });
  }
  if (classified === "sweep_refuse") {
    return turn({ class: "sweep_refuse", answer: SWEEP_REFUSE, claimIds: [], silence: false });
  }
  if (classified === "compare_refuse") {
    return turn({ class: "compare_refuse", answer: COMPARE_REFUSE, claimIds: [], silence: false });
  }
  if (classified === "audit_refuse") {
    return turn({ class: "audit_refuse", answer: AUDIT_REFUSE, claimIds: [], silence: false });
  }

  if (!input.memoryOn) {
    if (classified === "lookup" || classified === "rescue" || classified === "packaging") {
      return memoryOffAnswer(input.bundle);
    }
    return maybeLlmAsk(input, craftOnlyAnswer(input.bundle, MEMORY_OFF_CHANNEL));
  }

  if (classified === "lookup") {
    if (questionWantsCtr(question) && eligibleCtrClaims(input.bundle).length === 0) {
      const mixed = mixedFormatUnknown(input.bundle);
      if (mixed && (mixed.id === "channel:ctr-mixed" || mixed.id === "channel:format-split")) {
        return silence(SILENCE_MIXED_FORMAT, [mixed.id]);
      }
      return silence(SILENCE_CTR, ctrUnknowns(input.bundle).map((claim) => claim.id));
    }
    const hits = lookupHits(input.bundle, question);
    if (hits.length > 0) {
      return turn({
        class: "lookup",
        answer: formatClaimList(hits, LOOKUP_PREFIX),
        claimIds: hits.map((claim) => claim.id),
        silence: false,
      });
    }
    if (questionWantsHold(question)) {
      return silence(SILENCE_GENERIC, holdUnknowns(input.bundle).map((claim) => claim.id));
    }
    return silence(SILENCE_GENERIC);
  }

  if (classified === "rescue") {
    const recs = recommendRescue(input.catalog, undefined, { learnFromNonPublic: input.learnFromNonPublic });
    if (recs.length === 0) {
      return silence(SILENCE_RESCUE);
    }
    const lines = recs.map((rec) => `**${rec.title}** — ${stripGuardrails(rec.body)}`);
    return turn({
      class: "rescue",
      answer: [
        "These deserve a second shot — people who watched them stayed, but not many clicked:",
        bullets(lines),
        "Open **Rescue** to give them a fresh title and thumbnail.",
      ].join("\n\n"),
      claimIds: [...new Set(recs.flatMap((rec) => rec.claimIds))],
      silence: false,
    });
  }

  if (classified === "packaging") {
    const packaging = channelClaims(input.bundle).filter((claim) => claim.topic === "packaging");
    if (packaging.length > 0) {
      return turn({
        class: "packaging",
        answer: formatClaimList(packaging, LOOKUP_PREFIX),
        claimIds: packaging.map((claim) => claim.id),
        silence: false,
      });
    }
  }

  const channel = channelClaims(input.bundle);
  const fallback =
    channel.length > 0
      ? templateAsk(input.bundle)
      : craftOnlyAnswer(input.bundle, ASK_THIN_INTRO);
  return maybeLlmAsk(input, fallback);
}

/** Engine dump is for models only — never the creator thread. */
export function doctorEnginePromptPayload(bundle: IntelligenceBundle): string {
  return formatIntelligenceForEngine(bundle);
}
