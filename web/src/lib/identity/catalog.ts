import type { IdentityCard } from "./types.ts";

export type IdentityFieldKind = "text" | "list";

export type IdentityFieldDef = {
  key: string;
  label: string;
  kind: IdentityFieldKind;
  hint?: string;
  /** Tap-to-pick choices; a text field with options renders as chips. */
  options?: string[];
  /** Suggested tags for list fields. */
  suggestions?: string[];
  placeholder?: string;
  /** Shown up front; everything else sits under "Fine-tune". */
  essential?: boolean;
};

const FREQ = ["Rarely", "Sometimes", "Often"];

export const CHANNEL_FIELDS: IdentityFieldDef[] = [
  { key: "title", label: "Channel name", kind: "text", essential: true },
  { key: "topic", label: "Topic", kind: "text", essential: true, placeholder: "Chess, history, personal finance…" },
  { key: "audience", label: "Who it’s for", kind: "text", essential: true, placeholder: "Curious beginners who…" },
  { key: "core_promise", label: "Promise", kind: "text", essential: true, placeholder: "Every video leaves you able to…" },
  { key: "formats", label: "Formats", kind: "list", essential: true, suggestions: ["Explainer", "Story", "Tutorial", "Review", "Listicle", "Commentary", "Interview"] },
  { key: "typical_video_types", label: "Video types", kind: "list", suggestions: ["Deep dive", "Quick tip", "Reaction", "Case study", "Behind the scenes"] },
  { key: "tone_boundaries", label: "Tone", kind: "text", options: ["Calm", "Playful", "Serious", "Bold"] },
  { key: "language", label: "Language", kind: "text", placeholder: "English" },
  { key: "cta_philosophy", label: "Calls to action", kind: "text", options: ["None", "Soft", "Direct"] },
  { key: "longform_shorts_preference", label: "Mostly makes", kind: "text", essential: true, options: ["Long-form", "Shorts", "Both"] },
  { key: "avoid", label: "Never", kind: "list", essential: true, placeholder: "Clickbait, swearing…" },
];

export const THUMB_FIELDS: IdentityFieldDef[] = [
  { key: "face_usage", label: "Your face", kind: "text", essential: true, options: ["On", "Off", "Graphic-only"] },
  { key: "face_dominance", label: "Face size", kind: "text", options: ["Small", "Medium", "Large"] },
  { key: "text_amount", label: "Text on thumbnail", kind: "text", essential: true, options: ["None", "1–3 words", "Short line"] },
  { key: "visual_density", label: "Busyness", kind: "text", essential: true, options: ["Minimal", "Balanced", "Packed"] },
  { key: "contrast", label: "Contrast", kind: "text", options: ["Soft", "Balanced", "Punchy"] },
  { key: "composition", label: "Layout", kind: "text", options: ["Centered", "Split", "Rule of thirds"] },
  { key: "background_complexity", label: "Background", kind: "text", options: ["Plain", "Some detail", "Scene"] },
  { key: "realistic_graphic_balance", label: "Style", kind: "text", essential: true, options: ["Photo", "Mixed", "Graphic"] },
  { key: "colors_motifs", label: "Colors and motifs", kind: "text", essential: true, placeholder: "Navy and gold, marble busts…" },
  { key: "avoid", label: "Never", kind: "list", placeholder: "Red arrows, shocked faces…" },
];

export const SCRIPT_FIELDS: IdentityFieldDef[] = [
  { key: "structure", label: "Structure", kind: "text", options: ["Problem → fix", "Story arc", "Countdown", "Q&A"] },
  { key: "hook_style", label: "Opens with", kind: "text", essential: true, options: ["A question", "A bold claim", "A story", "The result"] },
  { key: "sentence_length", label: "Sentences", kind: "text", essential: true, options: ["Short", "Mixed", "Long"] },
  { key: "sentence_complexity", label: "Wording", kind: "text", options: ["Simple", "Mixed", "Rich"] },
  { key: "humour", label: "Humour", kind: "text", essential: true, options: ["None", "Light", "Lots"] },
  { key: "rhetorical_questions", label: "Rhetorical questions", kind: "text", options: FREQ },
  { key: "first_person", label: "Talks about self", kind: "text", options: FREQ },
  { key: "analogy_frequency", label: "Analogies", kind: "text", options: FREQ },
  { key: "technical_depth", label: "Depth", kind: "text", essential: true, options: ["Beginner", "Intermediate", "Expert"] },
  { key: "transitions", label: "Transitions", kind: "text", options: ["Seamless", "Signposted", "Hard cuts"] },
  { key: "cta_style", label: "Calls to action", kind: "text", options: ["None", "Soft", "Direct"] },
  { key: "banned_cliches", label: "Never say", kind: "list", essential: true, placeholder: "“Smash that like button”…" },
];

export const VOICE_PROFILE_FIELDS: IdentityFieldDef[] = [
  { key: "cadence", label: "Cadence", kind: "text", options: ["Even", "Varied", "Punchy"] },
  { key: "energy", label: "Energy", kind: "text", essential: true, options: ["Calm", "Steady", "High"] },
  { key: "pacing", label: "Pace", kind: "text", essential: true, options: ["Slow", "Medium", "Fast"] },
  { key: "filler_policy", label: "Filler words", kind: "text", options: ["Remove", "Keep a little"] },
  { key: "vocabulary_notes", label: "Words you use", kind: "text", essential: true, placeholder: "Says “basically” a lot, avoids jargon…" },
];

export const FIELDS_BY_CARD: Record<IdentityCard, IdentityFieldDef[]> = {
  creator: [],
  channel: CHANNEL_FIELDS,
  creative_thumb: THUMB_FIELDS,
  creative_script: SCRIPT_FIELDS,
  creative_voice: VOICE_PROFILE_FIELDS,
};

export const FACE_USAGE_KEY = "face_usage";
export { STYLE_REFERENCES_KEY } from "./style-references.ts";

const YOUTUBE_SEED_KEYS = new Set(["title"]);

/** CTR / hold / lift never belong in Identity, even as YouTube-derived seeds. */
const FORBIDDEN_METRIC_KEY = /(^|[._-])(ctr|hold|impressions?|retention|avp|lift)([._-]|$)/i;

export function isAllowedYoutubeSeedKey(card: IdentityCard, key: string): boolean {
  if (card !== "channel") return false;
  if (FORBIDDEN_METRIC_KEY.test(key)) return false;
  return YOUTUBE_SEED_KEYS.has(key);
}

export function isForbiddenIdentityMetricKey(key: string): boolean {
  return FORBIDDEN_METRIC_KEY.test(key);
}

export function fieldDef(card: IdentityCard, key: string): IdentityFieldDef | undefined {
  return FIELDS_BY_CARD[card].find((item) => item.key === key);
}

export function provenanceLabel(provenance: "creator_set" | "youtube_derived" | "teal_derived"): string {
  if (provenance === "youtube_derived") return "YouTube-derived";
  if (provenance === "teal_derived") return "Teal-derived";
  return "You set this";
}
