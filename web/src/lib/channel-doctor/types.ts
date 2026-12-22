import type { CatalogIntelligenceRow, IntelligenceBundle } from "../intelligence/types.ts";

export const DOCTOR_QUESTION_CLASSES = [
  "connect",
  "lookup",
  "ask",
  "rescue",
  "packaging",
  "silence",
  "sweep_refuse",
  "compare_refuse",
  "audit_refuse",
] as const;

export type DoctorQuestionClass = (typeof DOCTOR_QUESTION_CLASSES)[number];

export type DoctorMessageRole = "user" | "doctor";

export type DoctorTurn = {
  class: DoctorQuestionClass;
  answer: string;
  claimIds: string[];
  silence: boolean;
  usedLlm: boolean;
  /** Model Lab only: who wrote the reply, or why the template answered. */
  model?: string;
};

export type DoctorLlmDraft = {
  answer: string;
  claimIds: string[];
  silence: boolean;
};

export type DoctorHistoryTurn = { role: DoctorMessageRole; body: string };

export type DoctorAskCompleter = (input: {
  question: string;
  bundle: IntelligenceBundle;
  history?: DoctorHistoryTurn[];
  identity?: string;
  /** Model-only read of the owned catalog (titles, formats, views, rhythm). */
  channelBrief?: string;
}) => Promise<DoctorLlmDraft | null>;

export type DoctorAnswerInput = {
  hasChannel: boolean;
  memoryOn: boolean;
  bundle: IntelligenceBundle;
  catalog: CatalogIntelligenceRow[];
  /** Channel learning setting; Rescue peers follow it. */
  learnFromNonPublic?: boolean;
  question: string;
  /** Recent thread turns, oldest first, so the chat has memory. */
  history?: DoctorHistoryTurn[];
  /** Creator-set Identity (topic, audience, vibe) so advice fits the channel. */
  identity?: string;
  /** Channel name, for the model's channel brief. */
  channelTitle?: string | null;
  /** Not connected: a brief of the first My channels entry's public profile. Turns "connect" into a public-data chat. */
  publicBrief?: string | null;
  /** Channels picked in the context chip (≤ 5 channels, ≤ 12 videos), model-only. */
  contextBrief?: string | null;
  /** Text of files attached to this question only (never stored). */
  attachmentBrief?: string | null;
  completeAsk?: DoctorAskCompleter;
};

export type DoctorMessageRecord = {
  id: string;
  threadId: string;
  role: DoctorMessageRole;
  body: string;
  questionClass: DoctorQuestionClass;
  claimIds: string[];
  memoryOn: boolean;
  model?: string | null;
  createdAt: Date;
};

export type DoctorThreadRecord = {
  id: string;
  userId: string;
  channelId: string | null;
  title: string | null;
  messages: DoctorMessageRecord[];
};

/** One row in the chat list (Channel Doctor rail, My Work). */
export type DoctorThreadSummary = {
  id: string;
  /** Null: saved before YouTube was connected. */
  channelId: string | null;
  title: string;
  preview: string;
  updatedAt: Date;
};
