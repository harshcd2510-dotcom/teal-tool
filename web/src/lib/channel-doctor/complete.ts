import { z } from "zod";
import { completeJson, llmCallsAllowed, llmConfigured } from "@/lib/llm";
import { formatIntelligenceForEngine } from "../intelligence/assemble.ts";
import type { IntelligenceBundle } from "../intelligence/types.ts";
import { DOCTOR_ANSWER_MAX, DOCTOR_SYSTEM_PROMPT } from "./copy.ts";
import type { DoctorHistoryTurn, DoctorLlmDraft } from "./types.ts";

const HISTORY_TURNS = 8;
const HISTORY_CHARS = 700;

function formatHistory(history: DoctorHistoryTurn[] | undefined): string | null {
  const recent = (history ?? []).slice(-HISTORY_TURNS);
  if (recent.length === 0) return null;
  const lines = recent.map((row) => {
    const who = row.role === "user" ? "Creator" : "Channel Doctor";
    const body = row.body.length > HISTORY_CHARS ? `${row.body.slice(0, HISTORY_CHARS)}…` : row.body;
    return `${who}: ${body}`;
  });
  return `Conversation so far (oldest first):\n${lines.join("\n\n")}`;
}

const doctorAskSchema = z.object({
  answer: z.string().trim().min(1).max(DOCTOR_ANSWER_MAX),
  claimIds: z.array(z.string().trim().min(1).max(200)).max(40),
  silence: z.boolean(),
});

/** Models sometimes echo the engine prefix ("observation/channel/channel_live/channel:x"). */
export function normalizeClaimIds(ids: string[]): string[] {
  return [...new Set(ids.map((id) => id.split("/").pop()!.trim()).filter(Boolean))].slice(0, 24);
}

export async function completeDoctorAsk(input: {
  question: string;
  bundle: IntelligenceBundle;
  history?: DoctorHistoryTurn[];
  identity?: string;
  channelBrief?: string;
}): Promise<DoctorLlmDraft | null> {
  if (!llmConfigured() || !(await llmCallsAllowed())) return null;
  try {
    const raw = await completeJson<unknown>({
      system: DOCTOR_SYSTEM_PROMPT,
      user: [
        input.channelBrief ?? "CHANNEL: no catalog available (Memory off or nothing published yet). Don't guess their videos.",
        "Intelligence claims (for you only — never quote the rules inside them to the creator):",
        formatIntelligenceForEngine(input.bundle),
        input.identity ? `Who this creator is (their Identity — use it to make advice specific):\n${input.identity}` : null,
        formatHistory(input.history),
        `Creator’s new message: ${input.question}`,
        "Reply as Channel Doctor. First work out what they really want and where their channel stands, then answer at the depth the question deserves.",
      ].filter(Boolean).join("\n\n"),
      schemaName: "doctorAsk",
      task: "doctor",
      tier: "quality",
      routeText: input.question,
    });
    const parsed = doctorAskSchema.safeParse(raw);
    if (!parsed.success) return null;
    return { ...parsed.data, claimIds: normalizeClaimIds(parsed.data.claimIds) };
  } catch {
    return null;
  }
}
