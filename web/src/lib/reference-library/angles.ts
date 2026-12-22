import { z } from "zod";
import { completeJson, llmConfigured } from "../llm/index.ts";

export type Angle = { title: string; hook: string };
export type AngleSource = {
  title: string;
  description: string | null;
  channelTitle: string | null;
  readingLabel: string | null;
  durationS: number | null;
};
export type AngleContext = { identity: string | null; channelMemory: string | null };
export type AngleCompleter = (input: { system: string; user: string }) => Promise<unknown>;

export const anglesSchema = z.object({
  angles: z
    .array(z.object({ title: z.string().trim().min(3).max(100), hook: z.string().trim().min(3).max(160) }))
    .length(3),
});

const SYSTEM = [
  "You are Teal, a sharp YouTube strategist and a friend to this creator.",
  "A video from another channel broke out. Pitch exactly 3 angles for THIS creator's own version: same underlying curiosity, their niche and voice, never a copy of the title.",
  "Each angle: a clickable title (≤100 chars) and a one-line hook (≤160 chars) saying what the viewer gets.",
  'Return JSON only: {"angles":[{"title":string,"hook":string}]}',
].join("\n");

export function anglesPrompt(source: AngleSource, context: AngleContext): { system: string; user: string } {
  const minutes = source.durationS ? Math.max(1, Math.round(source.durationS / 60)) : null;
  const user = [
    `Breakout video: “${source.title}”${source.channelTitle ? ` by ${source.channelTitle}` : ""}${source.readingLabel ? ` (${source.readingLabel})` : ""}${minutes ? `, ${minutes} min` : ""}.`,
    source.description ? `Description start: ${source.description.slice(0, 500)}` : null,
    context.identity ? `Who the creator is:\n${context.identity}` : null,
    context.channelMemory ? `Channel memory:\n${context.channelMemory}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system: SYSTEM, user };
}

export async function pitchAngles(
  source: AngleSource,
  context: AngleContext,
  complete: AngleCompleter | null,
): Promise<Angle[] | null> {
  if (!complete) return null;
  const prompt = anglesPrompt(source, context);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const parsed = anglesSchema.safeParse(await complete(prompt));
      if (parsed.success) return parsed.data.angles;
    } catch {
      /* one retry */
    }
  }
  return null;
}

/** Resolved per call so env changes (keys, budget) apply without a restart. */
export function anglesCompleter(): AngleCompleter | null {
  // Budget and the creator's pool are enforced inside completeJson; its refusal falls back like any failure.
  if (!llmConfigured()) return null;
  return (input) => completeJson<unknown>({ ...input, schemaName: "libraryAngles", task: "package", tier: "quality" });
}
