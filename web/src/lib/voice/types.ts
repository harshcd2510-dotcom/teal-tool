export const VOICE_PARSE_VERSION = 1;
export const MAX_VOICE_BYTES = 5 * 1024 * 1024;
export const MAX_VOICE_CUES = 8_000;
export const MAX_IDENTITY_VOICE_TRANSCRIPTS = 10;
export const VOICE_CLAIM_TEXT_MAX = 280;
export const VOICE_EVIDENCE_MAX = 3;
export const VOICE_EVIDENCE_CHARS = 96;

export const VOICE_CLAIM_KEYS = [
  "vocabulary",
  "cadence",
  "hook",
  "rhythm",
  "structure",
  "storytelling",
  "sample",
] as const;

export type VoiceClaimKey = (typeof VOICE_CLAIM_KEYS)[number];
export type VoiceSource = "identity" | "project_context";
export type CaptionFormat = "srt" | "vtt";
/** Captions, or a script the creator pasted (`text`, no timing). */
export type VoiceFormat = CaptionFormat | "text";

export type CaptionCue = {
  startMs: number;
  endMs: number;
  text: string;
};

export type ParsedCaptions = {
  format: VoiceFormat;
  cues: CaptionCue[];
  durationMs: number;
  normalizedText: string;
};

export type ParseCaptionsResult =
  | { ok: true; parsed: ParsedCaptions & { format: CaptionFormat } }
  | { ok: false; error: string };

export type VoiceClaimDraft = {
  key: VoiceClaimKey;
  text: string;
  evidence: string[];
};

export type VoiceIngestPayload = {
  filename: string;
  contentType: string;
  format: VoiceFormat;
  contentSha256: string;
  bytes: Buffer;
  parsed: ParsedCaptions;
  claims: VoiceClaimDraft[];
};
