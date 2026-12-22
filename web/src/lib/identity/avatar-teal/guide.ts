import { z } from "zod";
import { completeJson, llmCallsAllowed, llmConfigured } from "@/lib/llm";
import { fieldDef, FIELDS_BY_CARD, isForbiddenIdentityMetricKey } from "../catalog.ts";
import type { IdentityCard } from "../types.ts";
import type { AvatarStep } from "./plan.ts";

export type AvatarExtract = { card: IdentityCard; key: string; value: string | string[] };

export type AvatarGuideDraft = { reply: string; fields: AvatarExtract[] };

/** Cards Avatar Teal may fill. Face photos stay a manual upload. */
const GUIDE_CARDS: IdentityCard[] = ["channel", "creative_thumb", "creative_script", "creative_voice"];

export const AVATAR_SYSTEM_PROMPT = [
  "You are Avatar Teal — a friendly, upbeat guide inside Teal Tool who helps a YouTube creator shape their Identity (who the channel is for, their vibe and visual style) through a quick chat.",
  "",
  "Each turn you get the question you just asked, the creator’s answer, and the Identity fields you can fill.",
  "1. Extract field values from the answer. Fill the asked field first; also fill any other listed field the answer clearly covers. Never guess beyond what they said.",
  "   - Keep values short and in the creator’s words (topic: a phrase, audience: one line, promise: one line).",
  "   - Fields with options: use one of the options exactly, or omit it.",
  "   - List fields: an array of short strings. `formats` are content types (Explainer, Tutorial…), never lengths like Shorts or long-form — length goes in longform_shorts_preference.",
  "2. Write `reply`: one short, warm reaction (max 20 words) that shows you got it — specific to what they said, casual, no questions, no emoji spam. Don’t repeat their answer back verbatim. Don’t ask the next question; the app does that.",
  "Never mention CTR, views, analytics numbers, or AI models.",
  "Return JSON { \"reply\": string, \"fields\": [{ \"card\": string, \"key\": string, \"value\": string | string[] }] }.",
].join("\n");

const draftSchema = z.object({
  reply: z.string().trim().min(1).max(400),
  fields: z
    .array(
      z.object({
        card: z.string(),
        key: z.string(),
        value: z.union([z.string(), z.array(z.string())]),
      }),
    )
    .max(16)
    .default([]),
});

function fieldCatalog(): string {
  return GUIDE_CARDS.flatMap((card) =>
    FIELDS_BY_CARD[card]
      .filter((def) => def.key !== "title")
      .map((def) => {
        const shape = def.options
          ? `one of: ${def.options.join(" | ")}`
          : def.kind === "list"
            ? `list of short strings${def.suggestions ? ` (like: ${def.suggestions.join(", ")})` : ""}`
            : "short text";
        return `- ${card}.${def.key} (${def.label}): ${shape}`;
      }),
  ).join("\n");
}

/** Keeps only known, non-metric fields with option-valid values. */
export function cleanExtracts(raw: { card: string; key: string; value: string | string[] }[]): AvatarExtract[] {
  const out: AvatarExtract[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    const card = row.card as IdentityCard;
    if (!GUIDE_CARDS.includes(card)) continue;
    if (row.key === "title" || isForbiddenIdentityMetricKey(row.key)) continue;
    const def = fieldDef(card, row.key);
    if (!def) continue;
    const id = `${card}:${row.key}`;
    if (seen.has(id)) continue;
    let value: string | string[] | null = null;
    if (def.kind === "list") {
      const items = (Array.isArray(row.value) ? row.value : row.value.split(","))
        .map((item) => item.trim().slice(0, 80))
        .filter(Boolean);
      value = items.length > 0 ? [...new Set(items)].slice(0, 12) : null;
    } else {
      const text = (Array.isArray(row.value) ? row.value.join(", ") : row.value).trim();
      if (def.options) {
        value = def.options.find((option) => option.toLowerCase() === text.toLowerCase()) ?? null;
      } else {
        value = text ? text.slice(0, 300) : null;
      }
    }
    if (value == null) continue;
    seen.add(id);
    out.push({ card, key: row.key, value });
  }
  return out;
}

export async function completeAvatarTurn(input: {
  step: AvatarStep;
  answer: string;
  known: string;
}): Promise<AvatarGuideDraft | null> {
  if (!llmConfigured() || !(await llmCallsAllowed())) return null;
  try {
    const raw = await completeJson<unknown>({
      system: AVATAR_SYSTEM_PROMPT,
      user: [
        `Fields you can fill:\n${fieldCatalog()}`,
        input.known ? `Already known about this creator:\n${input.known}` : null,
        `You asked (${input.step.target.card}.${input.step.target.key}): ${input.step.ask}`,
        `Creator answered: ${input.answer}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      schemaName: "avatarTealTurn",
      task: "identity_guide",
      tier: "quality",
      routeText: input.answer,
    });
    const parsed = draftSchema.safeParse(raw);
    if (!parsed.success) return null;
    return { reply: parsed.data.reply, fields: cleanExtracts(parsed.data.fields) };
  } catch {
    return null;
  }
}
