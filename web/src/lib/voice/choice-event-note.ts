/**
 * Agent 4 owns TEAL-native choice events (generated / chose / rejected / edited).
 * This path does not emit telemetry.
 *
 * Natural later events:
 *   voice_transcript_uploaded  — Identity owned .srt/.vtt stored
 *   voice_claims_derived       — bounded speaking-style claims written
 *
 * Do not treat those as YouTube Analytics pooling. Do not build the writer here.
 */
export type VoiceChoiceEventHint = {
  kind: "voice_transcript_uploaded" | "voice_claims_derived";
  userId: string;
  transcriptId: string;
};
