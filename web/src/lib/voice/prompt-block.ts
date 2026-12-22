import { measuredSummary, type VoiceExcerpt, type VoiceProfile } from "./profile.ts";

/**
 * The creator's voice as model instructions. One block, used by every place that writes words the
 * creator will say: Produce Script, Tools → Script, Ask Teal script edits and the Best voice pass.
 * It is appended last to the system prompt, after the house style and the engine's rules.
 *
 * Priority it states: facts rules, the required output shape and this Video's notes win; then the
 * creator's voice; then the generic house style. The house style's anti-AI rules still hold for
 * anything the creator doesn't really say.
 */

export type VoicePrompt = {
  /** Instructions for the system prompt. */
  block: string;
  /** Phrases the humanizer must leave alone, because the creator really says them. */
  keepPhrases: string[];
  /**
   * The short version for written copy the creator's audience reads (titles, thumbnail text,
   * description, tags, research notes): their language and tone, without the spoken-voice detail.
   */
  copy?: string;
};

/** Language and tone for written copy: a Hinglish channel gets Hinglish titles, not English ones. */
export function copyVoiceLine(profile: Pick<VoiceProfile, "language" | "stats" | "tone">): string {
  const language = languageLine(profile);
  if (!language) return "";
  const tone = profile.tone.trim() ? ` Their tone: ${profile.tone.trim().replace(/\.$/, "")}.` : "";
  return `CREATOR LANGUAGE: titles, thumbnail text, descriptions and tags are read by this creator's audience, so write them in the creator's language, the way their own titles read. ${language}${tone} Search phrases use the words their viewers would type. The creator's notes for this video win if they ask for another language.`;
}

const EXCERPT_ORDER: VoiceExcerpt["kind"][] = ["opening", "explaining", "story", "transition", "closing"];

/** A spread of excerpts: an opening first, then one of each other kind, then the rest. */
export function pickExcerpts(excerpts: VoiceExcerpt[], max: number): VoiceExcerpt[] {
  const out: VoiceExcerpt[] = [];
  for (const kind of EXCERPT_ORDER) {
    const hit = excerpts.find((row) => row.kind === kind && !out.includes(row));
    if (hit) out.push(hit);
    if (out.length >= max) return out;
  }
  for (const row of excerpts) {
    if (out.length >= max) break;
    if (!out.includes(row)) out.push(row);
  }
  return out;
}

const MIXED_LANGUAGE = /hinglish|hindi|devanagari|urdu|tamil|telugu|marathi|bengali|bangla|punjabi|gujarati|kannada|malayalam|\bmix/i;

/**
 * The language rule, made concrete. Models asked for "Hindi" drift into Devanagari and models asked
 * for "Hinglish" drift into English; the counted script share settles which letters to use unless
 * the description (possibly the creator's own words) already names a script.
 */
export function languageLine(profile: Pick<VoiceProfile, "language" | "stats">): string {
  const language = profile.language.trim().replace(/\.$/, "");
  if (!language) return "";
  const { devanagariShare, romanHindiShare } = profile.stats;
  let script = "";
  if (!/devanagari|roman|latin|script/i.test(language)) {
    if (devanagariShare >= 60) script = " Write Hindi in Devanagari, as they do.";
    else if (devanagariShare < 15 && romanHindiShare >= 6) script = " Write Hindi words in Roman letters, as they do, never in Devanagari.";
  }
  const mixed = MIXED_LANGUAGE.test(language) || romanHindiShare >= 6 || devanagariShare >= 15;
  const keepMix = mixed
    ? " Keep their mix: words they say in English stay English, their Hindi stays as casual as theirs, and the script never drifts into pure English or formal (shuddh) Hindi."
    : "";
  return `Language: ${language}.${script}${keepMix}`;
}

export function voicePrompt(profile: VoiceProfile | null, options: { maxExcerpts?: number } = {}): VoicePrompt | null {
  if (!profile) return null;
  const traits: string[] = [];
  const add = (label: string, value: string) => {
    if (value.trim()) traits.push(`- ${label}: ${value.trim()}`);
  };
  // The counted summary only restates the language and sentence lines below; a model's or the
  // creator's own summary says something they don't.
  if (profile.summary.trim() !== measuredSummary(profile.stats)) add("In short (addressed to the creator)", profile.summary);
  add("Sentences", profile.sentences);
  add("Explaining", profile.explaining);
  add("Tone", profile.tone);
  add("Humour", profile.humour);
  add("To the viewer", profile.addressesViewer);
  add("Openings", profile.openings);
  add("Moving between points", profile.transitions);
  add("Endings", profile.closings);
  if (profile.avoid.length > 0) add("Never", profile.avoid.join("; "));

  const phrases =
    profile.signaturePhrases.length > 0
      ? `Phrases they really say: ${profile.signaturePhrases.map((phrase) => `"${phrase}"`).join(", ")}. Use them sparingly and only where they would naturally say one: at most one in a short piece, two or three across a full script, never one in every section. A script stuffed with catchphrases reads as a parody.`
      : "";

  const excerpts = pickExcerpts(profile.excerpts, options.maxExcerpts ?? 4)
    .map((row) => `[${row.kind}] "${row.text}"`)
    .join("\n");

  const block = [
    "CREATOR VOICE",
    "Write every line the creator will say out loud the way they actually talk, so they could read it to camera without changing a word. This section overrides the general writing style above. It never overrides: the facts rules (no invented facts, numbers, names or quotes), the required output format, number of sections and target length, or the creator's own notes for this video (if those ask for another language or style, follow them).",
    languageLine(profile),
    traits.length > 0 ? `How they talk:\n${traits.join("\n")}` : "",
    phrases,
    "Where the general style rules clash with how they really talk (longer sentences, rhetorical questions, a word from the banned list they actually use), follow the creator. Everything they don't really say still follows the general rules: no stock AI phrases.",
    excerpts
      ? `Their own words, to match for rhythm, word choice, language mix and energy. Never reuse their sentences, stories, examples or jokes; the new script is about something else:\n${excerpts}`
      : "",
    profile.thin ? "This voice comes from a small sample. Apply it lightly; when unsure, write plainly in their language." : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { block, keepPhrases: profile.signaturePhrases, copy: copyVoiceLine(profile) || undefined };
}

/** Appends the voice block to a system prompt; unchanged when there is no voice. */
export function withVoiceBlock(system: string, voice: Pick<VoicePrompt, "block"> | null | undefined): string {
  return voice?.block ? `${system}\n\n${voice.block}` : system;
}
