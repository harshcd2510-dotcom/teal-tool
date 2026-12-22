import type { DoctorQuestionClass } from "./types.ts";

/**
 * Bulk agent jobs (rewrite every title, re-audit each upload) stay refused.
 * A channel overview or strategy question is a conversation, not a sweep
 *, so it goes to the model.
 */
const SWEEP_RE =
  /\b(re-?audit (the |my )?(whole |entire )?catalog|re-?audit (every|each|all( of)?( my)?) (videos?|uploads?)|(rewrite|retitle|redo) (every|each|all( of)?( my)?) (videos?|uploads?|titles?|thumbnails?))\b/i;
/** Library reference channels are not owned data. Famous creators as examples are fine. */
const COMPARE_RE =
  /\b(vs\.? (my )?references?|compared? (to|with) my references?|reference channels?|library channels?|weaker at than my references)\b/i;
const AUDIT_RE = /\b(audit score|health score|channel score|ai score|\/\s*100|out of 100)\b/i;
const LOOKUP_RE =
  /\b(browse ctr|search ctr|my ctr|this channel'?s ctr|impressions|median hold|hold median|how many videos|catalog (size|count)|what(?:'|’)s my(?: 90-day)? (browse|search|ctr|hold))\b/i;
const REASONING_RE = /^\s*(why|how (can|do|should|could)|what should|should i|help me)\b/i;
const RESCUE_RE =
  /\b(rescue|under-?packaged|underperform(?:ed)?|views lag|deserve rescue|packaging triage)\b/i;
const PACKAGING_RE =
  /\b(packaging pattern|which video types|video types are working|what should i repeat)\b/i;

export function classifyDoctorQuestion(
  question: string,
  input: { hasChannel: boolean },
): DoctorQuestionClass {
  if (!input.hasChannel) return "connect";
  const text = question.trim();
  if (!text) return "ask";
  if (SWEEP_RE.test(text)) return "sweep_refuse";
  if (COMPARE_RE.test(text)) return "compare_refuse";
  if (AUDIT_RE.test(text)) return "audit_refuse";
  // "Why is my CTR low?" wants reasoning, not a number read back.
  if (REASONING_RE.test(text) && !/\bwhat(?:'|’)s my\b/i.test(text)) return RESCUE_RE.test(text) ? "rescue" : "ask";
  if (LOOKUP_RE.test(text)) return "lookup";
  if (RESCUE_RE.test(text)) return "rescue";
  if (PACKAGING_RE.test(text)) return "packaging";
  return "ask";
}

export function questionWantsCtr(question: string): boolean {
  return /\bctr|impressions|packaging pattern|thumbnail|browse|search\b/i.test(question);
}

export function questionWantsHold(question: string): boolean {
  return /\bhold|retention|underperform\b/i.test(question);
}
