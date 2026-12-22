import { aiTellCount } from "../llm/humanize.ts";
import { normalizeForMatch, voiceStats } from "./profile.ts";

/**
 * How close a piece of writing sounds to a creator's own words, by counting: sentence length,
 * questions, first person, language mix, AI tells and the creator's phrases. Used by the voice eval
 * (scripts/voice-eval.ts) next to a blind model judge; never shown to creators as a score.
 */
export type VoiceFingerprint = {
  medianSentenceWords: number | null;
  questionShare: number | null;
  firstPersonShare: number;
  romanHindiShare: number;
  devanagariShare: number;
  aiTellsPer100: number;
  phraseHits: number;
};

export function voiceFingerprint(text: string, phrases: readonly string[] = []): VoiceFingerprint {
  const stats = voiceStats([{ id: "x", filename: "x", format: "text", text, durationMs: 0 }]);
  const normalized = ` ${normalizeForMatch(text)} `;
  return {
    medianSentenceWords: stats.medianSentenceWords,
    questionShare: stats.questionShare,
    firstPersonShare: stats.firstPersonShare,
    romanHindiShare: stats.romanHindiShare,
    devanagariShare: stats.devanagariShare,
    aiTellsPer100: stats.words > 0 ? Math.round((100 * aiTellCount(text)) / stats.words) : 0,
    phraseHits: phrases.filter((phrase) => normalized.includes(` ${normalizeForMatch(phrase)} `)).length,
  };
}

/** 0 is identical; each term is capped at 1 so no single trait dominates. Lower is closer. */
export function voiceDistance(candidate: VoiceFingerprint, reference: VoiceFingerprint): number {
  const term = (a: number | null, b: number | null, scale: number) =>
    a == null || b == null ? 0 : Math.min(1, Math.abs(a - b) / scale);
  const parts = [
    term(candidate.medianSentenceWords, reference.medianSentenceWords, 10),
    term(candidate.questionShare, reference.questionShare, 20),
    term(candidate.firstPersonShare, reference.firstPersonShare, 6),
    // Language mix matters most: a Hinglish creator getting pure English is the worst miss.
    2 * term(candidate.romanHindiShare, reference.romanHindiShare, 15),
    2 * term(candidate.devanagariShare, reference.devanagariShare, 40),
    Math.min(1, candidate.aiTellsPer100 / 2),
  ];
  return Math.round(100 * parts.reduce((sum, value) => sum + value, 0)) / 100;
}
