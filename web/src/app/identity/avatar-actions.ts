"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { fieldDef, type IdentityCard } from "@/lib/identity";
import { completeAvatarTurn } from "@/lib/identity/avatar-teal/guide";
import {
  AVATAR_DONE,
  AVATAR_STEPS,
  directValue,
  filledKeys,
  nextStep,
  progress,
  stepById,
  templateAck,
  type AvatarStep,
} from "@/lib/identity/avatar-teal/plan";
import { acceptTealSuggestion, listIdentityFields, saveIdentityField } from "@/lib/identity/store";
import { meteredAction } from "@/lib/metering/session";
import { markChannelStepAnswered } from "@/lib/settings/creator-settings";

export type AvatarTurnResult =
  | { error: string }
  | {
      reply: string;
      next: Pick<AvatarStep, "id" | "ask" | "chips" | "multi" | "placeholder"> | null;
      progress: { done: number; total: number };
      saved: string[];
    };

function publicStep(step: AvatarStep | null): Pick<AvatarStep, "id" | "ask" | "chips" | "multi" | "placeholder"> | null {
  if (!step) return null;
  return { id: step.id, ask: step.ask, chips: step.chips, multi: step.multi, placeholder: step.placeholder };
}

function label(card: IdentityCard, key: string): string {
  return fieldDef(card, key)?.label ?? key;
}

export async function answerAvatarTeal(...args: Parameters<typeof answerAvatarTealImpl>): ReturnType<typeof answerAvatarTealImpl> {
  return meteredAction(() => answerAvatarTealImpl(...args), (error) => ({ error }));
}

async function answerAvatarTealImpl(input: {
  stepId: string;
  answer: string;
  /** Tapped chips skip the model: the answer already is the value. */
  viaChip?: boolean;
  skip?: boolean;
  skipped?: string[];
  /** Start over from the first empty question; writes nothing. */
  resume?: boolean;
}): Promise<AvatarTurnResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { error: "Sign in first." };
  if (!process.env.DATABASE_URL) return { error: "Database is not configured." };

  if (input.resume) {
    const filled = filledKeys(await listIdentityFields(userId));
    const next = nextStep(filled);
    return {
      reply: next ? "" : "Everything’s filled in already. Tweak any card below whenever you like.",
      next: publicStep(next),
      progress: progress(filled),
      saved: [],
    };
  }

  const step = stepById(input.stepId);
  if (!step) return { error: "Unknown question." };
  const answer = input.answer.trim().slice(0, 1000);

  const stored = await listIdentityFields(userId);
  const saved: string[] = [];
  let reply = input.skip ? "No worries, skipping that one." : templateAck(AVATAR_STEPS.indexOf(step));

  if (!input.skip && answer) {
    const direct = directValue(step, answer);
    const draft = input.viaChip
      ? null
      : await completeAvatarTurn({
          step,
          answer,
          known: stored
            .filter((row) => row.card !== "creator")
            .map((row) => `${row.card}.${row.key}: ${Array.isArray(row.value) ? row.value.join(", ") : String(row.value)}`)
            .join("\n"),
        });
    if (draft?.reply) reply = draft.reply;

    const own = draft?.fields.find((row) => row.card === step.target.card && row.key === step.target.key);
    const ownValue = own?.value ?? direct;
    if (ownValue != null) {
      const result = await saveIdentityField({ userId, card: step.target.card, key: step.target.key, value: ownValue });
      if (result.ok) saved.push(label(step.target.card, step.target.key));
    }

    // Bonus fields the answer clearly covered — never over something already set.
    const filledBefore = filledKeys(stored);
    for (const extra of draft?.fields ?? []) {
      if (extra.card === step.target.card && extra.key === step.target.key) continue;
      if (filledBefore.has(`${extra.card}:${extra.key}`)) continue;
      const result = await acceptTealSuggestion({ userId, card: extra.card, key: extra.key, value: extra.value });
      if (result.ok) saved.push(label(extra.card, extra.key));
    }
  }

  const filled = filledKeys(await listIdentityFields(userId));
  const next = nextStep(filled, { afterId: step.id, skipped: [...(input.skipped ?? []), ...(input.skip ? [step.id] : [])] });

  revalidatePath("/identity");
  revalidatePath("/");
  return {
    reply: next ? reply : `${reply}\n\n${AVATAR_DONE}`,
    next: publicStep(next),
    progress: progress(filled),
    saved,
  };
}

/** Avatar Teal's "Which channel is yours?" was answered or skipped: never ask this account again. */
export async function markChannelStepAnsweredAction(): Promise<void> {
  const session = await auth();
  if (!session?.user?.id || !process.env.DATABASE_URL) return;
  await markChannelStepAnswered(session.user.id);
}
