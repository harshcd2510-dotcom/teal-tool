import { stripForecastLanguage } from "../engines/sanitize.ts";
import type { IntelligenceBundle, IntelligenceClaim } from "../intelligence/types.ts";
import type { DoctorLlmDraft } from "./types.ts";

const FORBIDDEN_FORECAST =
  /\+\d+(?:\.\d+)?\s*%|\bpredicted lift\b|\bctr will\b|\baudit score\b|\bhealth score\b|\blift of\b/i;

/** Meta-caveats the creator should never read. The model is told this; this is the net. */
const DISCLAIMER_RE =
  /\s*\(?\b(?:this is )?(?:not a forecast|not an audit score|correlation only|not this channel[’']s data|youtube craft\s*[—–-]\s*not this channel[’']s data)\b[^.\n)]*[.)]?/gi;

/** Keeps Markdown line structure: strips per line instead of collapsing newlines. */
export function tidyDoctorMarkdown(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const indent = line.match(/^\s*/)?.[0] ?? "";
      const body = line.slice(indent.length);
      if (!body) return "";
      const cleaned = stripForecastLanguage(body.replace(DISCLAIMER_RE, ""));
      return cleaned ? `${indent}${cleaned}` : "";
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const ASK_TEAL_RE = /\bask teal\b|\bproducer\b/i;

export function doctorCopyLeaksAssistantName(text: string): boolean {
  return ASK_TEAL_RE.test(text);
}

export function hasForbiddenForecastLanguage(text: string): boolean {
  return FORBIDDEN_FORECAST.test(text);
}

export function percentFigures(text: string): string[] {
  return [...text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((match) => match[1]!);
}

export function allowedPercentFigures(claims: IntelligenceClaim[]): Set<string> {
  const allowed = new Set<string>();
  for (const claim of claims) {
    for (const figure of percentFigures(`${claim.text} ${(claim.evidence ?? []).join(" ")}`)) {
      allowed.add(figure);
    }
  }
  return allowed;
}

export function claimsById(bundle: IntelligenceBundle, ids: string[]): IntelligenceClaim[] {
  const all = [...bundle.claims, ...bundle.unknowns];
  return ids
    .map((id) => all.find((claim) => claim.id === id))
    .filter((claim): claim is IntelligenceClaim => Boolean(claim));
}

export type GroundResult =
  | { ok: true; draft: DoctorLlmDraft }
  | { ok: false; reason: string };

/**
 * Grounds a model draft against the claims (and the owned catalog's hold %).
 * Returns why a draft was refused so the Model Lab can show it.
 */
export function groundDoctorDraftWithReason(
  draft: DoctorLlmDraft,
  bundle: IntelligenceBundle,
  extraPercents: ReadonlySet<string> = new Set(),
): GroundResult {
  if (draft.silence) {
    return { ok: true, draft: { answer: "", claimIds: [], silence: true } };
  }
  const cited = claimsById(bundle, draft.claimIds).filter((claim) => claim.kind !== "unknown");
  const eligibleIds = new Set(bundle.claims.map((claim) => claim.id));
  const claimIds = draft.claimIds.filter((id) => eligibleIds.has(id));
  if (hasForbiddenForecastLanguage(draft.answer)) return { ok: false, reason: "forecast language" };
  const answer = tidyDoctorMarkdown(draft.answer);
  if (!answer) return { ok: false, reason: "empty after cleanup" };
  if (doctorCopyLeaksAssistantName(answer)) return { ok: false, reason: "named Ask Teal / Producer" };
  const allowed = allowedPercentFigures(cited.length > 0 ? cited : bundle.claims);
  for (const figure of extraPercents) allowed.add(figure);
  for (const figure of percentFigures(answer)) {
    if (!allowed.has(figure)) return { ok: false, reason: `invented ${figure}%` };
  }
  if (!bundle.memoryOn) {
    const leaked = [...bundle.claims, ...bundle.unknowns].some(
      (claim) =>
        claim.scope === "channel" &&
        (answer.includes(claim.text) || (claim.evidence ?? []).some((row) => row && answer.includes(row))),
    );
    if (leaked) return { ok: false, reason: "Memory off leak" };
    if (/\b(browse|search) ctr\b/i.test(answer) && /\d/.test(answer)) return { ok: false, reason: "Memory off CTR" };
  }
  return { ok: true, draft: { answer, claimIds, silence: false } };
}

export function groundDoctorDraft(
  draft: DoctorLlmDraft,
  bundle: IntelligenceBundle,
  extraPercents?: ReadonlySet<string>,
): DoctorLlmDraft | null {
  const result = groundDoctorDraftWithReason(draft, bundle, extraPercents);
  return result.ok ? result.draft : null;
}
