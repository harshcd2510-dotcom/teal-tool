import type { IntelligenceBundle } from "../intelligence/types";

export type BrainPriors = {
  packaging: Record<string, unknown>;
  content: Record<string, unknown>;
  structure: Record<string, unknown>;
  creator: Record<string, unknown>;
  ready: boolean;
};

export type IdentityCardName =
  | "creator"
  | "channel"
  | "creative_thumb"
  | "creative_script"
  | "creative_voice";

export type IdentityProvenanceName = "creator_set" | "youtube_derived" | "teal_derived";

export type IdentityEnabledState = {
  global: boolean;
  creator: boolean;
  channel: boolean;
  thumb: boolean;
  script: boolean;
  voice: boolean;
};

export type IdentityCardClaim = {
  card: IdentityCardName;
  key: string;
  value: unknown;
  provenance: IdentityProvenanceName;
  locked: boolean;
};

export type IdentityInput = {
  refs: Array<{ kind: "front" | "three_quarter" | "smile"; r2Key: string }>;
  cards?: IdentityCardClaim[];
  enabled?: IdentityEnabledState;
};

export type PackageDraft = {
  slot: "a" | "b" | "c";
  job: "browse" | "search" | "returning";
  title: string;
  why: string;
  recommended: boolean;
};

export type SectionDraft = {
  idx: number;
  startLabel: string;
  estS: number;
  title: string;
  talkingPoints: string;
  fullScript: string;
  visualCue: string;
};

export type BrollDraft = {
  sectionIdx: number;
  kind: "film" | "generate";
  title: string;
  prompt: string;
};

export type EngineContext = {
  topic: string;
  notes?: string;
  sourceUrl?: string;
  kind: "next" | "rescue" | "partial_tool";
  brain: BrainPriors;
  identity: IdentityInput;
  selectedPackage?: PackageDraft;
  tier?: "instant" | "quality";
  /** Default false. Explicit opt-in later; do not generate the creator's face in B-roll. */
  allowCreatorFaceInBroll?: boolean;
  lessons?: VerifiedLesson[];
  intelligence?: IntelligenceBundle;
  /** The creator's writing voice (Identity → Voice). Absent when Voice is off or not built. */
  voice?: { block: string; keepPhrases: string[]; copy?: string } | null;
  /** Best mode: after the script is written, one more pass rewrites it in the creator's voice. */
  voicePolish?: boolean;
  channelMemoryOn?: boolean;
  format?: "long" | "short" | "auto";
  targetLengthKey?: string;
  targetWordCount?: number | null;
  durationHint?: string;
  /** The Research digest. Thumbnail, Script and Kit are written from it, so the pack agrees. */
  research?: string;
  /** The written script, for producers that work from it (B-roll). */
  sections?: Array<{ idx: number; title: string; talkingPoints: string; fullScript?: string }>;
};

export type VerifiedLesson = {
  id: string;
  kind: "packaging" | "content" | "structure";
  belief: string;
  evidenceN: number;
  confidence: "low" | "medium" | "high";
  applied?: boolean;
};

export type ThumbnailDraft = {
  slot: "a" | "b" | "c";
  promise: string;
  composition: string;
  textOnThumb: string;
  identity: "graphic_only" | "face_ready";
  refKeys: string[];
  genInstructions: string;
  renderer: string;
  renderStatus: "deferred" | "ready";
};

export type ClipDraft = {
  sectionIdx: number;
  kind: "film" | "generate";
  title: string;
  prompt: string;
  renderer: string;
  facePolicy: "default_off" | "opt_in";
  renderStatus: "deferred" | "ready";
};
