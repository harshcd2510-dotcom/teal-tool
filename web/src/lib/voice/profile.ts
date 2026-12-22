import { createHash } from "node:crypto";
import { z } from "zod";
import { SCRIPT_FIELDS, VOICE_PROFILE_FIELDS } from "../identity/catalog.ts";

/**
 * Creator writing voice. Built from the creator's own Identity voice evidence:
 * captions they exported and scripts they pasted. Never from a scrape, never from another creator.
 *
 * Two layers:
 * - measured: counted from the text (pace, sentence length, language mix, repeated phrases,
 *   real passages). Works with no model.
 * - model: a model reads samples and describes the voice; every quote it returns is checked
 *   against the sources and dropped if it is not really there.
 */

export const VOICE_PROFILE_VERSION = 1;
/** Text the profile model reads, spread across sources. About 9k tokens. */
export const MAX_PROFILE_SOURCE_CHARS = 36_000;
export const MAX_EXCERPTS = 8;
export const EXCERPT_MIN_WORDS = 12;
export const EXCERPT_MAX_CHARS = 600;
export const MAX_SIGNATURE_PHRASES = 12;
/** Counting alone finds fewer phrases worth trusting than a model reading. */
export const MAX_MEASURED_PHRASES = 6;
/** Longer than this and a "phrase" is a sentence: copying it would be parody. */
export const PHRASE_MAX_WORDS = 6;
export const MAX_AVOID = 12;
const TEXT_FIELD_MAX = 280;
/** Less evidence than this and the profile says it is thin. */
export const THIN_EVIDENCE_WORDS = 600;

export const VOICE_EXCERPT_KINDS = ["opening", "explaining", "story", "transition", "closing"] as const;
export type VoiceExcerptKind = (typeof VOICE_EXCERPT_KINDS)[number];

export type VoiceExcerpt = { kind: VoiceExcerptKind; text: string };

export type VoiceStats = {
  words: number;
  /** Spoken words per minute; captions only (pasted scripts have no timing). */
  wordsPerMinute: number | null;
  /** Null when the text has too little punctuation to split sentences (auto-captions). */
  medianSentenceWords: number | null;
  /** Percent of sentences that are questions; null without punctuation. */
  questionShare: number | null;
  /** Percent of words that are I / me / my / we / our (or main / mera / hum). */
  firstPersonShare: number;
  /** Percent of letters in Devanagari. */
  devanagariShare: number;
  /** Percent of words that are common romanized Hindi words. */
  romanHindiShare: number;
};

/** Identity card fields the profile can suggest. The creator accepts each one explicitly. */
export const VOICE_SUGGESTION_FIELDS = [
  { card: "creative_script", key: "hook_style" },
  { card: "creative_script", key: "sentence_length" },
  { card: "creative_script", key: "humour" },
  { card: "creative_script", key: "rhetorical_questions" },
  { card: "creative_script", key: "first_person" },
  { card: "creative_script", key: "transitions" },
  { card: "creative_voice", key: "pacing" },
  { card: "creative_voice", key: "energy" },
] as const;

export type VoiceSuggestionKey = `${(typeof VOICE_SUGGESTION_FIELDS)[number]["card"]}.${(typeof VOICE_SUGGESTION_FIELDS)[number]["key"]}`;

export type VoiceProfile = {
  version: typeof VOICE_PROFILE_VERSION;
  /** "model" when a model described the voice; "measured" when only counting ran. */
  basis: "model" | "measured";
  summary: string;
  language: string;
  addressesViewer: string;
  sentences: string;
  /** How they make a point land: stories, comparisons, numbers, steps. */
  explaining: string;
  tone: string;
  humour: string;
  openings: string;
  transitions: string;
  closings: string;
  signaturePhrases: string[];
  avoid: string[];
  excerpts: VoiceExcerpt[];
  stats: VoiceStats;
  suggestions: Partial<Record<VoiceSuggestionKey, string>>;
  sourceCount: number;
  thin: boolean;
};

/** Fields a creator can edit. Editing one locks it against rebuilds. */
export const VOICE_PROFILE_TEXT_KEYS = [
  "summary",
  "language",
  "addressesViewer",
  "sentences",
  "explaining",
  "tone",
  "humour",
  "openings",
  "transitions",
  "closings",
] as const;
export const VOICE_PROFILE_LIST_KEYS = ["signaturePhrases", "avoid"] as const;
export type VoiceProfileTextKey = (typeof VOICE_PROFILE_TEXT_KEYS)[number];
export type VoiceProfileListKey = (typeof VOICE_PROFILE_LIST_KEYS)[number];
export type VoiceProfileEditableKey = VoiceProfileTextKey | VoiceProfileListKey;

export function isVoiceProfileEditableKey(value: unknown): value is VoiceProfileEditableKey {
  return (
    typeof value === "string" &&
    ([...VOICE_PROFILE_TEXT_KEYS, ...VOICE_PROFILE_LIST_KEYS] as readonly string[]).includes(value)
  );
}

export type VoiceSourceText = {
  id: string;
  filename: string;
  format: "srt" | "vtt" | "text";
  text: string;
  durationMs: number;
};

// ---------------------------------------------------------------------------
// Text helpers

/** Language detection: common romanized Hindi words, function words and talk markers alike. */
const ROMAN_HINDI = new Set(
  `hai hain nahi nahin kya kyun kyon toh aur bhi mein ki ka ke ko se yeh ye woh wo tha thi raha rahe rahi hoga hogi kar karo karna karte karta bhai yaar accha acha matlab ekdum abhi sab kuch jo agar lekin phir fir apna apne apni humko mujhe tumhe aap aapko dekho chalo samjho samajh`.split(
    /\s+/,
  ),
);

/**
 * Romanized Hindi grammar words: they carry no voice on their own ("main bhi", "ki ka"). Talk
 * markers like "bhai", "yaar", "dekho", "matlab" are NOT here: those are exactly what a voice is.
 */
const HINDI_FUNCTION = new Set(
  `hai hain ho hoga hogi tha thi nahi nahin na kya kyun kyon toh to aur bhi mein me main mai ki ka ke ko se par pe ye yeh woh wo jo is us isko usko iska uska ek do hum tum aap mera meri mere tera teri apna apne apni sab kuch abhi ab jab tab phir fir lekin agar ya raha rahe rahi kar karo karna karte karta karti kiya hua hui gaya gayi diya liya wala wali wale aaj hi pehle baad kaise kaisa kitna kab kahan aise waise jaise bahut bohot zyada thoda sirf`.split(
    /\s+/,
  ),
);

const FIRST_PERSON = new Set(["i", "i'm", "im", "i've", "i'd", "me", "my", "mine", "we", "we're", "our", "us", "main", "mera", "meri", "mere", "hum", "humara", "hamara", "mujhe"]);

const STOPWORDS = new Set(
  `a an the and or but if in on at to for of as is was are were be been it this that these those you your we our they their i me my with from by not no so just like really very can will would should about into over out up then than too also here there what when where who how why which do does did have has had get got its it's i'm you're that's there's going gonna`.split(
    /\s+/,
  ),
);

/** A phrase can't start on these: "the thing", "ki video". */
const WEAK_START = new Set(`a an the my your our their his her its ki ka ke ko se par pe`.split(/\s+/));
/** A phrase can't end on these: "here's the", "video mein", "and if". */
const WEAK_END = new Set(
  `a an the of to in on at for with by from into about and or but as than that which this these those my your our their his her its every each some any very really is are was were be been am will would can could should has have had do does did ki ka ke ko se mein me par pe aur ya`.split(
    /\s+/,
  ),
);

const FILLER = new Set(["um", "umm", "uh", "uhh", "uhm", "hmm", "erm", "ah", "huh"]);

/** Lines that are about the channel, not the voice: never a sample of how they talk. */
const BOILERPLATE =
  /\b(?:subscrib\w*|bell icon|sponsor(?:ed|s)?|promo code|discount code|use (?:my |the )?code|link (?:is )?in the description|description (?:box|mein|me)|patreon|affiliate|(?:hit|smash|drop) (?:the |that |a )?like|like (?:karo|kar do|kar dena|kariye|kijiye))\b/i;

/**
 * Lowercase, unify quotes, drop punctuation, collapse spaces. Used for verbatim checks.
 * Combining marks stay: Devanagari vowel signs are part of the word, not punctuation.
 */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\p{L}\p{M}\p{N}'\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(text: string): string[] {
  return normalizeForMatch(text).split(" ").filter(Boolean);
}

function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?।])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((100 * part) / whole) : 0;
}

function clipText(text: unknown, max = TEXT_FIELD_MAX): string {
  if (typeof text !== "string") return "";
  const trimmed = text.trim().replace(/\s+/g, " ");
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1)).replace(/\s+\S*$/, "")}…`;
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Enough sentence punctuation to trust sentence splits (auto-captions usually have none). */
function isPunctuated(text: string): boolean {
  const rows = sentencesOf(text);
  return rows.length >= 3 && wordCount(text) / rows.length <= 45;
}

/** Times `needle` (normalized) occurs as whole words across normalized sources. */
function occurrences(needle: string, normalizedSources: string[]): number {
  if (!needle) return 0;
  const pattern = ` ${needle} `;
  let total = 0;
  for (const source of normalizedSources) {
    const padded = ` ${source} `;
    let at = padded.indexOf(pattern);
    while (at !== -1) {
      total += 1;
      at = padded.indexOf(pattern, at + pattern.length - 1);
    }
  }
  return total;
}

// ---------------------------------------------------------------------------
// Measured layer

export function voiceStats(sources: VoiceSourceText[]): VoiceStats {
  const all = sources.map((source) => source.text).join("\n");
  const toks = tokens(all);
  const words = toks.length;

  let timedWords = 0;
  let timedMs = 0;
  for (const source of sources) {
    if (source.format === "text" || source.durationMs < 30_000) continue;
    timedWords += wordCount(source.text);
    timedMs += source.durationMs;
  }
  const wordsPerMinute = timedMs > 0 ? Math.round(timedWords / (timedMs / 60_000)) : null;

  // Auto-captions often have no punctuation; sentence stats would be one giant "sentence".
  const sentenceRows = sources.flatMap((source) => sentencesOf(source.text));
  const punctuated = sentenceRows.length >= 8 && words / Math.max(1, sentenceRows.length) <= 45;
  const lengths = punctuated ? sentenceRows.map((row) => wordCount(row)).filter((n) => n > 0) : [];
  const questions = punctuated ? sentenceRows.filter((row) => /\?\s*$/.test(row)).length : 0;

  const letters = all.match(/\p{L}/gu) ?? [];
  const devanagari = all.match(/[ऀ-ॿ]/g) ?? [];

  return {
    words,
    wordsPerMinute: wordsPerMinute && wordsPerMinute > 40 && wordsPerMinute < 400 ? wordsPerMinute : null,
    medianSentenceWords: punctuated ? median(lengths) : null,
    questionShare: punctuated ? pct(questions, sentenceRows.length) : null,
    firstPersonShare: pct(toks.filter((tok) => FIRST_PERSON.has(tok)).length, words),
    devanagariShare: pct(devanagari.length, letters.length),
    romanHindiShare: pct(toks.filter((tok) => ROMAN_HINDI.has(tok)).length, words),
  };
}

export function languageFromStats(stats: VoiceStats): string {
  if (stats.devanagariShare >= 60) return "Hindi, written in Devanagari";
  if (stats.devanagariShare >= 15) return "Mix of Hindi (Devanagari) and English";
  if (stats.romanHindiShare >= 15) return "Hinglish: Hindi and English mixed, written in Roman letters";
  if (stats.romanHindiShare >= 6) return "Mostly English with some Hindi words";
  return "English";
}

/** Stretches between sentence ends and commas: a phrase never crosses one. */
function phraseUnits(text: string): string[] {
  return text
    .split(/[.!?।,;:…–—]+|\s-\s/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function phraseShaped(words: string[]): boolean {
  if (words.some((word) => /\p{N}/u.test(word) || FILLER.has(word))) return false;
  if (words.every((word) => STOPWORDS.has(word) || HINDI_FUNCTION.has(word))) return false;
  if (WEAK_START.has(words[0]) || WEAK_END.has(words[words.length - 1])) return false;
  return new Set(words).size > 1;
}

function bigramsOf(words: string[]): string[] {
  return words.slice(1).map((word, index) => `${words[index]} ${word}`);
}

/**
 * Phrases of 2–5 words the creator keeps saying. Deterministic:
 * - a phrase stays inside one clause and carries a real word (not "main bhi", not "and if you");
 * - it recurs: in at least two samples when there are several, and 3+ times unless it is 3+ words;
 * - the form they actually say wins: "toh bhai log" over "bhai log" when they always say both,
 *   "here's the thing" over "okay so here's the thing" when the longer one is rarer;
 * - it is a unit of speech: a whole clause at least once, or said in different surroundings. A
 *   window cut out of one sentence they repeat word for word ("every rupee for ninety") is not;
 * - spread across samples ranks first (topic words cluster in one video; a voice shows in all).
 */
export function repeatedPhrases(sources: VoiceSourceText[], limit = MAX_MEASURED_PHRASES): string[] {
  type Gram = { key: string; words: string[]; count: number; sources: number; context: string; varied: boolean; whole: boolean };
  const grams = new Map<string, Gram>();
  for (const source of sources) {
    const seen = new Set<string>();
    for (const unit of phraseUnits(source.text)) {
      const toks = tokens(unit);
      for (let n = 2; n <= 5; n += 1) {
        for (let i = 0; i + n <= toks.length; i += 1) {
          const words = toks.slice(i, i + n);
          if (!phraseShaped(words)) continue;
          const key = words.join(" ");
          const context = `${toks[i - 1] ?? ""}|${toks[i + n] ?? ""}`;
          const gram = grams.get(key) ?? { key, words, count: 0, sources: 0, context, varied: false, whole: false };
          gram.count += 1;
          gram.varied ||= gram.context !== context;
          gram.whole ||= n === toks.length;
          if (!seen.has(key)) {
            seen.add(key);
            gram.sources += 1;
          }
          grams.set(key, gram);
        }
      }
    }
  }

  const multi = sources.length > 1;
  const recurring = new Map(
    [...grams.values()]
      .filter((gram) => (multi ? gram.sources >= 2 && (gram.count >= 3 || gram.words.length >= 3) : gram.count >= 3))
      .filter((gram) => gram.whole || gram.varied)
      .map((gram) => [gram.key, gram]),
  );

  // For each phrase: the most-said longer phrase that contains it, and the most-said shorter one inside it.
  const longerCount = new Map<string, number>();
  const shorterCount = new Map<string, number>();
  for (const gram of recurring.values()) {
    for (let n = 2; n < gram.words.length; n += 1) {
      for (let i = 0; i + n <= gram.words.length; i += 1) {
        const inner = recurring.get(gram.words.slice(i, i + n).join(" "));
        if (!inner) continue;
        longerCount.set(inner.key, Math.max(longerCount.get(inner.key) ?? 0, gram.count));
        shorterCount.set(gram.key, Math.max(shorterCount.get(gram.key) ?? 0, inner.count));
      }
    }
  }

  const ranked = [...recurring.values()]
    .filter((gram) => (longerCount.get(gram.key) ?? 0) < 0.7 * gram.count)
    .filter((gram) => gram.count >= 0.5 * (shorterCount.get(gram.key) ?? 0))
    .sort(
      (a, b) =>
        b.sources - a.sources || b.count - a.count || b.words.length - a.words.length || a.key.localeCompare(b.key),
    );

  const out: string[] = [];
  const taken = new Set<string>();
  for (const gram of ranked) {
    // Shifted windows of one phrase ("bhai log aaj" next to "toh bhai log") share a word pair.
    const pairs = bigramsOf(gram.words);
    if (pairs.some((pair) => taken.has(pair))) continue;
    pairs.forEach((pair) => taken.add(pair));
    out.push(gram.key);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * A real passage of about 30–90 words: whole sentences when the text is punctuated, skipping
 * sponsor and subscribe lines. Auto-captions have no sentence ends, so they get a word window
 * marked with "…" where it is cut.
 */
function passageAt(text: string, where: "start" | "middle"): string | null {
  if (isPunctuated(text)) {
    const rows = sentencesOf(text);
    const picked: string[] = [];
    let words = 0;
    for (let i = where === "start" ? 0 : Math.floor(rows.length / 2); i < rows.length; i += 1) {
      const row = rows[i];
      if (BOILERPLATE.test(row)) {
        if (picked.length > 0) break;
        continue;
      }
      const n = wordCount(row);
      if (picked.length > 0 && (words + n > 90 || [...picked, row].join(" ").length > EXCERPT_MAX_CHARS)) break;
      picked.push(row);
      words += n;
      if (words >= 30) break;
    }
    const passage = clipText(picked.join(" "), EXCERPT_MAX_CHARS);
    return wordCount(passage) >= EXCERPT_MIN_WORDS ? passage : null;
  }
  const all = text.trim().split(/\s+/).filter(Boolean);
  const window = 45;
  const begin = where === "start" ? 0 : Math.max(0, Math.floor(all.length / 2) - Math.floor(window / 2));
  const slice = all.slice(begin, begin + window).join(" ");
  if (wordCount(slice) < EXCERPT_MIN_WORDS || BOILERPLATE.test(slice)) return null;
  const body = clipText(slice, EXCERPT_MAX_CHARS);
  const cutEnd = begin + window < all.length && !body.endsWith("…");
  return `${begin > 0 ? "…" : ""}${body}${cutEnd ? "…" : ""}`;
}

/** How they open (one real opening) and how they explain (the middle of other samples). */
function measuredExcerpts(sources: VoiceSourceText[]): VoiceExcerpt[] {
  const out: VoiceExcerpt[] = [];
  const add = (kind: VoiceExcerptKind, text: string | null) => {
    if (!text || out.some((row) => normalizeForMatch(row.text) === normalizeForMatch(text))) return;
    out.push({ kind, text });
  };
  let openedFrom = -1;
  for (const [index, source] of sources.entries()) {
    const opening = passageAt(source.text, "start");
    if (!opening) continue;
    add("opening", opening);
    openedFrom = index;
    break;
  }
  const order = [...sources.filter((_, index) => index !== openedFrom), ...(openedFrom >= 0 ? [sources[openedFrom]] : [])];
  for (const source of order) {
    if (out.length >= 3) break;
    add("explaining", passageAt(source.text, "middle"));
  }
  return out;
}

function optionIn(card: "creative_script" | "creative_voice", key: string, value: string): string | null {
  const fields = card === "creative_script" ? SCRIPT_FIELDS : VOICE_PROFILE_FIELDS;
  const options = fields.find((field) => field.key === key)?.options ?? [];
  const hit = options.find((option) => option.toLowerCase() === value.trim().toLowerCase());
  return hit ?? null;
}

function measuredSuggestions(stats: VoiceStats): VoiceProfile["suggestions"] {
  const out: VoiceProfile["suggestions"] = {};
  if (stats.medianSentenceWords != null) {
    out["creative_script.sentence_length"] =
      stats.medianSentenceWords <= 10 ? "Short" : stats.medianSentenceWords <= 18 ? "Mixed" : "Long";
  }
  if (stats.questionShare != null) {
    out["creative_script.rhetorical_questions"] =
      stats.questionShare >= 12 ? "Often" : stats.questionShare >= 4 ? "Sometimes" : "Rarely";
  }
  out["creative_script.first_person"] =
    stats.firstPersonShare >= 5 ? "Often" : stats.firstPersonShare >= 2 ? "Sometimes" : "Rarely";
  if (stats.wordsPerMinute != null) {
    out["creative_voice.pacing"] = stats.wordsPerMinute < 130 ? "Slow" : stats.wordsPerMinute <= 170 ? "Medium" : "Fast";
  }
  return out;
}

function sentenceSize(words: number): "Short" | "Medium-length" | "Long" {
  return words <= 10 ? "Short" : words <= 18 ? "Medium-length" : "Long";
}

function sentencesLine(stats: VoiceStats): string {
  if (stats.medianSentenceWords == null) return "";
  const questions =
    stats.questionShare == null
      ? ""
      : stats.questionShare >= 12
        ? " Often asks the viewer a question."
        : stats.questionShare >= 4
          ? " Asks the odd question."
          : "";
  return `${sentenceSize(stats.medianSentenceWords)} sentences, about ${stats.medianSentenceWords} words each.${questions}`;
}

/** What counting alone can honestly say, in words a creator recognises. */
export function measuredSummary(stats: VoiceStats): string {
  const language =
    stats.devanagariShare >= 60
      ? "You speak Hindi, written in Devanagari"
      : stats.devanagariShare >= 15
        ? "You mix Hindi in Devanagari with English"
        : stats.romanHindiShare >= 15
          ? "You speak Hinglish, Hindi and English mixed in Roman letters"
          : stats.romanHindiShare >= 6
            ? "You speak mostly English with some Hindi words"
            : "You speak English";
  const sentences =
    stats.medianSentenceWords == null
      ? ""
      : `, in ${sentenceSize(stats.medianSentenceWords).toLowerCase()} sentences of about ${stats.medianSentenceWords} words`;
  const questions =
    stats.questionShare == null
      ? ""
      : stats.questionShare >= 12
        ? ", and you often ask the viewer questions"
        : stats.questionShare >= 4
          ? ", with the odd question to the viewer"
          : "";
  const wpm = stats.wordsPerMinute;
  const pace =
    wpm == null
      ? ""
      : wpm > 170
        ? ` You talk fast, about ${wpm} words a minute.`
        : wpm < 130
          ? ` You talk at an easy pace, about ${wpm} words a minute.`
          : ` You talk at a steady pace, about ${wpm} words a minute.`;
  return `${language}${sentences}${questions}.${pace}`;
}

/** The profile counting alone can give: no model, nothing invented. */
export function measuredProfile(sources: VoiceSourceText[]): VoiceProfile {
  const stats = voiceStats(sources);
  return {
    version: VOICE_PROFILE_VERSION,
    basis: "measured",
    summary: measuredSummary(stats),
    language: languageFromStats(stats),
    addressesViewer: "",
    sentences: sentencesLine(stats),
    explaining: "",
    tone: "",
    humour: "",
    openings: "",
    transitions: "",
    closings: "",
    signaturePhrases: repeatedPhrases(sources),
    avoid: [],
    excerpts: measuredExcerpts(sources),
    stats,
    suggestions: measuredSuggestions(stats),
    sourceCount: sources.length,
    thin: stats.words < THIN_EVIDENCE_WORDS,
  };
}

// ---------------------------------------------------------------------------
// Model layer

function snapStart(text: string, index: number): number {
  if (index <= 0) return 0;
  const space = text.indexOf(" ", index);
  return space === -1 ? text.length : space + 1;
}

function snapEnd(text: string, index: number): number {
  if (index >= text.length) return text.length;
  const space = text.lastIndexOf(" ", index);
  return space <= 0 ? index : space;
}

/**
 * Evenly spread samples within the budget: each long source's opening (how they start), middle
 * (how they explain) and end (how they close), cut on word boundaries so no quote starts mid-word.
 */
export function sampleSourcesForPrompt(sources: VoiceSourceText[], maxChars = MAX_PROFILE_SOURCE_CHARS): string {
  if (sources.length === 0) return "";
  const per = Math.floor(maxChars / sources.length);
  return sources
    .map((source, index) => {
      const text = source.text.trim().replace(/\s+/g, " ");
      let body = text;
      if (text.length > per) {
        const head = Math.floor(per * 0.4);
        const middle = Math.floor(per * 0.4);
        const tail = Math.floor(per * 0.2);
        const midStart = Math.max(head, Math.floor(text.length / 2 - middle / 2));
        body = [
          text.slice(0, snapEnd(text, head)),
          "[…]",
          text.slice(snapStart(text, midStart), snapEnd(text, midStart + middle)),
          "[…]",
          text.slice(snapStart(text, text.length - tail)),
        ].join(" ");
      }
      const kind =
        source.format === "text"
          ? "script the creator wrote"
          : isPunctuated(text)
            ? "captions of a published video"
            : "auto-captions of a published video, no punctuation";
      return `### Source ${index + 1} (${kind})\n${body}`;
    })
    .join("\n\n");
}

const optionLists = VOICE_SUGGESTION_FIELDS.map((field) => {
  const fields = field.card === "creative_script" ? SCRIPT_FIELDS : VOICE_PROFILE_FIELDS;
  const options = fields.find((def) => def.key === field.key)?.options ?? [];
  return `"${field.card}.${field.key}": one of ${options.map((option) => `"${option}"`).join(" | ")}`;
}).join("\n    ");

export function voiceProfilePrompt(sources: VoiceSourceText[], stats: VoiceStats): { system: string; user: string } {
  const system = `You study how one YouTube creator talks, so another writer can write new scripts on new topics that the creator could read to camera without changing a word.
You get samples of their own words: captions of videos they published (auto-captions often have no punctuation) and scripts they wrote. Describe HOW they talk, never WHAT the videos are about.

Return JSON:
{
  "summary": "2-3 sentences to the creator, starting 'You'. The things a regular viewer would recognise them by. Concrete; no praise; no empty words like 'engaging', 'authentic' or 'relatable'.",
  "language": "Language(s), script and how they mix, e.g. 'Hinglish in Roman letters: Hindi grammar and connectors (toh, matlab, dekho), English for tech and money words (budget, EMI, app); switches mid-sentence.'",
  "addressesViewer": "How they speak to the viewer: what they call them ('bhai log', 'dosto', 'you guys') and whether it is 'you', 'aap' or 'tum'. Empty if unclear.",
  "sentences": "Rhythm a writer can copy: typical length, fragments, repetition for emphasis, questions, how a line lands.",
  "explaining": "How they make a point land: what they reach for (a story from their own life, an everyday comparison and from which world, a number, steps) and how far they simplify.",
  "tone": "Register and energy: casual or formal, calm or hyped, warm or blunt, sure or careful.",
  "humour": "The kind of humour and how often, as a pattern ('pokes fun at his own past mistakes'), or 'Rare'.",
  "openings": "How they start a video, as a pattern a writer can follow on any topic.",
  "transitions": "How they move from one point to the next: the words or moves they use.",
  "closings": "How they end, and what, if anything, they ask the viewer to do.",
  "signaturePhrases": ["Up to 10 short phrases (1-6 words) that are theirs and recur in the samples"],
  "avoid": ["Up to 8 concrete things that would sound wrong from them, judged from what never shows up in the samples, e.g. 'formal Hindi like \\"parantu\\"', 'English idioms like \\"at the end of the day\\"', 'hype words like \\"insane\\"'"],
  "excerpts": [{ "kind": "opening" | "explaining" | "story" | "transition" | "closing", "text": "25-90 words from the samples" }],
  "suggestions": {
    ${optionLists}
  }
}

Quotes (signaturePhrases and excerpt texts):
- Copy the words exactly and in order from one place in the samples. Do not fix grammar or spelling, translate, shorten, skip a word or join two places. Anything not found in the samples word for word is thrown away.
- For auto-captions you may add punctuation and capital letters so the passage reads cleanly; that is not a change. Do not add or remove apostrophes.
- Excerpts: up to 8, at least one opening. Each is one complete thought that starts and ends at a natural break. Pick where the voice shows most (explaining something, a story, a reaction) and passages with no filler words to clean up. Skip sponsor reads, like-and-subscribe asks, lists of facts or numbers, and anything that only makes sense inside that video.
- Signature phrases: only what this creator says again and again (a greeting, a connector, a reaction, a sign-off). Not words everyone uses, not topic words, not filler like "um" or "you know".

Descriptions:
- Write each one as an instruction a writer can apply to a script about anything. Name the actual words and moves; "uses humour" or "engaging tone" is useless.
- Base everything on the samples. If they are thin or disagree with each other, say so in the summary instead of guessing.
- suggestions: include a key only when the samples clearly show it, using exactly one of the listed values.`;
  const measured = [
    `Counted from the samples: ${stats.words} words`,
    stats.wordsPerMinute != null ? `${stats.wordsPerMinute} spoken words per minute` : "",
    stats.medianSentenceWords != null ? `median sentence ${stats.medianSentenceWords} words` : "too little punctuation to count sentences",
    `language guess: ${languageFromStats(stats)}`,
  ]
    .filter(Boolean)
    .join("; ");
  return { system, user: `${measured}.\n\n${sampleSourcesForPrompt(sources)}` };
}

const looseString = z.string().optional().catch(undefined);

export const voiceProfileModelSchema = z.object({
  summary: looseString,
  language: looseString,
  addressesViewer: looseString,
  sentences: looseString,
  explaining: looseString,
  tone: looseString,
  humour: looseString,
  openings: looseString,
  transitions: looseString,
  closings: looseString,
  signaturePhrases: z.array(z.unknown()).optional().catch(undefined),
  avoid: z.array(z.unknown()).optional().catch(undefined),
  excerpts: z.array(z.unknown()).optional().catch(undefined),
  suggestions: z.record(z.string(), z.unknown()).optional().catch(undefined),
});

export type VoiceProfileModelOutput = z.infer<typeof voiceProfileModelSchema>;

/** True when `quote` appears in the sources after normalizing case, punctuation and spacing. */
export function quotedInSources(quote: string, normalizedSources: string[]): boolean {
  const needle = normalizeForMatch(quote);
  if (!needle) return false;
  return normalizedSources.some((source) => ` ${source} `.includes(` ${needle} `));
}

function excerptKind(value: unknown): VoiceExcerptKind {
  return (VOICE_EXCERPT_KINDS as readonly string[]).includes(String(value)) ? (value as VoiceExcerptKind) : "explaining";
}

/** "Unclear", "N/A" and friends are not a description; an empty field reads better and prompts less. */
const PLACEHOLDER = /^(?:n\/?a|unknown|unclear|not (?:clear|sure|enough[\w\s]*)|insufficient[\w\s]*|-+|—)\.?$/i;

function descriptive(value: unknown, max = TEXT_FIELD_MAX): string {
  const text = clipText(value, max);
  return PLACEHOLDER.test(text) ? "" : text;
}

/**
 * Turns a model answer into a profile. Quotes not found in the sources are dropped, and so are
 * "signature" phrases said only once (a one-off line is content, not voice); suggestions outside
 * the card's options are dropped; anything missing falls back to the measured layer.
 */
export function profileFromModel(
  raw: VoiceProfileModelOutput,
  sources: VoiceSourceText[],
  measured: VoiceProfile = measuredProfile(sources),
): VoiceProfile {
  const normalized = sources.map((source) => normalizeForMatch(source.text));

  const phrases: string[] = [];
  for (const item of raw.signaturePhrases ?? []) {
    const phrase = clipText(item, 80).replace(/^["“'‘]+|["”'’.,!?]+$/g, "").trim();
    const words = wordCount(phrase);
    if (words < 1 || words > PHRASE_MAX_WORDS) continue;
    if (occurrences(normalizeForMatch(phrase), normalized) < 2) continue;
    if (phrases.some((picked) => normalizeForMatch(picked) === normalizeForMatch(phrase))) continue;
    phrases.push(phrase);
    if (phrases.length >= MAX_SIGNATURE_PHRASES) break;
  }

  const excerpts: VoiceExcerpt[] = [];
  for (const item of raw.excerpts ?? []) {
    if (!item || typeof item !== "object") continue;
    const row = item as { kind?: unknown; text?: unknown };
    const text = typeof row.text === "string" ? row.text.trim().replace(/\s+/g, " ") : "";
    if (wordCount(text) < EXCERPT_MIN_WORDS || text.length > EXCERPT_MAX_CHARS) continue;
    if (BOILERPLATE.test(text) || !quotedInSources(text, normalized)) continue;
    const key = normalizeForMatch(text);
    // One passage inside another is the same example twice.
    if (excerpts.some((picked) => normalizeForMatch(picked.text).includes(key) || key.includes(normalizeForMatch(picked.text)))) continue;
    excerpts.push({ kind: excerptKind(row.kind), text });
    if (excerpts.length >= MAX_EXCERPTS) break;
  }
  if (!excerpts.some((row) => row.kind === "opening")) {
    const opening = measured.excerpts.find((row) => row.kind === "opening");
    if (opening) excerpts.unshift(opening);
  }

  const avoid = (raw.avoid ?? [])
    .map((item) => descriptive(item, 120))
    .filter(Boolean)
    .slice(0, MAX_AVOID);

  const suggestions: VoiceProfile["suggestions"] = { ...measured.suggestions };
  for (const field of VOICE_SUGGESTION_FIELDS) {
    const key = `${field.card}.${field.key}` as VoiceSuggestionKey;
    const value = raw.suggestions?.[key];
    // Measured numbers win over the model's impression for the countable fields.
    if (key in measured.suggestions || typeof value !== "string") continue;
    const option = optionIn(field.card, field.key, value);
    if (option) suggestions[key] = option;
  }

  const text = (value: string | undefined, fallback: string) => descriptive(value) || fallback;
  return {
    ...measured,
    basis: "model",
    summary: text(raw.summary, measured.summary),
    language: text(raw.language, measured.language),
    addressesViewer: text(raw.addressesViewer, ""),
    sentences: text(raw.sentences, measured.sentences),
    explaining: text(raw.explaining, ""),
    tone: text(raw.tone, ""),
    humour: text(raw.humour, ""),
    openings: text(raw.openings, ""),
    transitions: text(raw.transitions, ""),
    closings: text(raw.closings, ""),
    signaturePhrases: phrases.length > 0 ? phrases : measured.signaturePhrases,
    avoid,
    excerpts: excerpts.slice(0, MAX_EXCERPTS),
    suggestions,
  };
}

// ---------------------------------------------------------------------------
// Creator control

/** Locked keys keep the creator's value through a rebuild. */
export function mergeLockedProfile(next: VoiceProfile, previous: VoiceProfile | null, lockedKeys: string[]): VoiceProfile {
  if (!previous || lockedKeys.length === 0) return next;
  const out: VoiceProfile = { ...next };
  for (const key of lockedKeys) {
    if (!isVoiceProfileEditableKey(key)) continue;
    (out as Record<string, unknown>)[key] = previous[key];
  }
  return out;
}

export function excerptId(text: string): string {
  return createHash("sha256").update(normalizeForMatch(text)).digest("hex").slice(0, 16);
}

export function withoutHiddenExcerpts(profile: VoiceProfile, hidden: string[]): VoiceProfile {
  if (hidden.length === 0) return profile;
  const set = new Set(hidden);
  return { ...profile, excerpts: profile.excerpts.filter((row) => !set.has(excerptId(row.text))) };
}

/**
 * Sets one creator-edited field. Lists are one item per line; a single line is split on commas.
 * A phrase can hold a comma ("Dekho, simple hai"), so once there are lines, commas stay.
 */
export function applyProfileEdit(profile: VoiceProfile, key: VoiceProfileEditableKey, value: string): VoiceProfile {
  if ((VOICE_PROFILE_LIST_KEYS as readonly string[]).includes(key)) {
    const max = key === "avoid" ? MAX_AVOID : MAX_SIGNATURE_PHRASES;
    const items = value
      .split(value.includes("\n") ? /\n+/ : /,+/)
      .map((item) => clipText(item, 120))
      .filter(Boolean);
    return { ...profile, [key]: [...new Set(items)].slice(0, max) };
  }
  return { ...profile, [key]: clipText(value, 600) };
}

/** Which evidence a profile was built from. A new upload or removal changes it. */
export function voiceSourceKey(sources: Array<{ id: string }>): string {
  const ids = sources.map((source) => source.id).sort();
  return ids.length === 0 ? "" : createHash("sha256").update(`v${VOICE_PROFILE_VERSION}:${ids.join(",")}`).digest("hex").slice(0, 24);
}

/**
 * Reads a stored profile back; null when the JSON isn't a profile this version understands.
 * Text fields added after a profile was stored read as empty until the next build.
 */
export function parseStoredProfile(value: unknown): VoiceProfile | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<VoiceProfile>;
  if (row.version !== VOICE_PROFILE_VERSION || !row.stats || !Array.isArray(row.excerpts)) return null;
  const text = Object.fromEntries(
    VOICE_PROFILE_TEXT_KEYS.map((key) => [key, typeof row[key] === "string" ? row[key] : ""]),
  ) as Record<VoiceProfileTextKey, string>;
  return {
    ...(row as VoiceProfile),
    ...text,
    signaturePhrases: Array.isArray(row.signaturePhrases) ? row.signaturePhrases.map(String) : [],
    avoid: Array.isArray(row.avoid) ? row.avoid.map(String) : [],
    suggestions: row.suggestions && typeof row.suggestions === "object" ? row.suggestions : {},
  };
}
