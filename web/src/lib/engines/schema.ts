import { z } from "zod";
import { completeJson, llmConfigured } from "@/lib/llm";
import type { LlmTask, LlmTier } from "@/lib/llm/types";
import { UsageLimitError } from "@/lib/metering/errors";
import { noteQuality, type QualityOutcome } from "@/lib/llm/quality-log";
import { joinLlmText } from "./llm-text";
import type { BrollDraft, PackageDraft, SectionDraft } from "./types";

export { stripForecastLanguage, looksLikeMayaBoilerplate } from "./sanitize.ts";

export const packageDraftSchema: z.ZodType<PackageDraft> = z.object({
  slot: z.enum(["a", "b", "c"]),
  job: z.enum(["browse", "search", "returning"]),
  title: z.string().trim().min(4).max(120),
  why: z.string().trim().min(8).max(600),
  recommended: z.boolean(),
});

export const packagesResultSchema = z
  .object({
    packages: z.array(packageDraftSchema).length(3),
  })
  .refine((value) => new Set(value.packages.map((item) => item.slot)).size === 3, {
    message: "packages must use slots a, b, and c",
  })
  .refine((value) => new Set(value.packages.map((item) => item.job)).size === 3, {
    message: "packages must use jobs browse, search, and returning",
  })
  .refine((value) => value.packages.filter((item) => item.recommended).length === 1, {
    message: "exactly one package must be recommended",
  });

const scriptText = (min: number, max: number) =>
  z
    .unknown()
    .transform((value) => joinLlmText(value))
    .pipe(z.string().trim().min(min).max(max));

export const sectionDraftSchema: z.ZodType<SectionDraft> = z.object({
  idx: z.number().int().min(0).max(12),
  startLabel: z.string().trim().min(4).max(12),
  estS: z.number().int().min(8).max(600),
  title: z.string().trim().min(3).max(80),
  talkingPoints: scriptText(8, 4000),
  fullScript: scriptText(12, 12000),
  visualCue: scriptText(4, 240),
});

export function sectionsResultSchemaFor(sectionCount: number, hookMinS = 20, hookMaxS = 30) {
  const count = Math.min(10, Math.max(1, sectionCount));
  const expectedIdx = Array.from({ length: count }, (_, i) => i).join(",");
  return z
    .object({
      sections: z.array(sectionDraftSchema).length(count),
    })
    .refine(
      (value) =>
        value.sections
          .map((item) => item.idx)
          .sort((a, b) => a - b)
          .join(",") === expectedIdx,
      { message: `sections must be idx 0–${count - 1}` },
    )
    .refine((value) => {
      const hook = value.sections.find((item) => item.idx === 0);
      return hook != null && hook.estS >= hookMinS && hook.estS <= hookMaxS;
    }, { message: `hook must be about ${hookMinS}–${hookMaxS}s` });
}

export const sectionsResultSchema = sectionsResultSchemaFor(4, 20, 30);

export const brollDraftSchema: z.ZodType<BrollDraft> = z.object({
  sectionIdx: z.number().int().min(0).max(12),
  kind: z.enum(["film", "generate"]),
  title: z.string().trim().min(3).max(80),
  prompt: z.string().trim().min(8).max(600),
});

export const brollResultSchema = z
  .object({
    moments: z.array(brollDraftSchema).min(2).max(4),
  })
  .refine((value) => {
    const kinds = new Set(value.moments.map((item) => item.kind));
    return kinds.has("film") && kinds.has("generate");
  }, { message: "b-roll must mix film and generate" });

export const askTitleSchema = z.object({
  title: z.string().trim().min(4).max(120),
});

export const askResearchSchema = z.object({
  usefulMaterial: z
    .array(
      z.object({
        type: z.enum(["Fact", "Quote", "Stat", "Story", "Counterpoint"]),
        content: z.string().trim().min(8).max(800),
        source: z.string().trim().min(3).max(200),
      }),
    )
    .min(1)
    .max(16),
  sources: z
    .array(
      z.object({
        label: z.string().trim().min(2).max(160),
        url: z.string().trim().max(400).optional(),
      }),
    )
    .max(16)
    .optional(),
});

export const askEditPlanSchema = z.object({
  rows: z
    .array(
      z.object({
        timeLabel: z.string().trim().min(4).max(32),
        beat: z.string().trim().min(2).max(80),
        speakRef: z.string().trim().min(2).max(120),
        onScreen: z.string().trim().min(2).max(240),
        capture: z.string().trim().min(2).max(400),
        resources: z.string().trim().max(200).optional(),
        motionCue: z.string().trim().min(4).max(200).optional(),
      }),
    )
    .min(1)
    .max(16),
});

export const askKitSchema = z.object({
  description: z.string().trim().min(8).max(8000).optional(),
  tags: z.array(z.string().trim().min(2).max(40)).max(16).optional(),
  chapters: z.string().trim().min(4).max(4000).optional(),
  checklist: z.array(z.string().trim().min(2).max(80)).max(16).optional(),
});

export const askSectionSchema = z.object({
  talkingPoints: z.string().trim().min(8).max(4000),
  fullScript: z.string().trim().min(12).max(8000),
});

export const askPackThumbSchema = z.object({
  slot: z.enum(["a", "b", "c"]),
  promise: z.string().trim().min(8).max(240),
  composition: z.string().trim().min(8).max(400),
  textOnThumb: z.string().trim().min(2).max(48),
  identity: z.enum(["graphic_only", "face_ready"]).optional(),
  genInstructions: z.string().trim().min(8).max(800),
});

export const askPackClipSchema = z.object({
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().min(3).max(80),
  prompt: z.string().trim().min(8).max(600),
});

export const askPackSchema = z.object({
  title: z.string().trim().min(4).max(120),
  sections: z
    .array(
      z.object({
        idx: z.number().int().min(0).max(12),
        talkingPoints: z.string().trim().min(8).max(4000),
        fullScript: z.string().trim().min(12).max(12000),
      }),
    )
    .min(1)
    .max(10),
  thumbnails: z.array(askPackThumbSchema).max(3).optional(),
  clips: z.array(askPackClipSchema).max(8).optional(),
});

export const askPackCoreSchema = askPackSchema.pick({
  title: true,
  sections: true,
});

export const thumbnailDraftSchema = z.object({
  slot: z.enum(["a", "b", "c"]),
  promise: z.string().trim().min(8).max(240),
  composition: z.string().trim().min(8).max(400),
  textOnThumb: z.string().trim().min(2).max(48),
  identity: z.enum(["graphic_only", "face_ready"]),
  genInstructions: z.string().trim().min(8).max(800),
});

export const thumbnailsResultSchema = z
  .object({
    thumbnails: z.array(thumbnailDraftSchema).length(3),
  })
  .refine((value) => new Set(value.thumbnails.map((item) => item.slot)).size === 3, {
    message: "thumbnails must use slots a, b, and c",
  });

/** Zod issues as short lines a model can act on ("packages: must have exactly 3 items"). */
export function describeSchemaIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => `- ${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}`)
    .join("\n");
}

/** The draft and its concrete problems: the model fixes them and keeps everything else. */
export function improveUserPrompt(user: string, draft: unknown, issues: string[]): string {
  return `${user}\n\n---\nYOUR DRAFT:\n${JSON.stringify(draft)}\n\nA quality check found these problems:\n${issues
    .map((issue) => `- ${issue}`)
    .join("\n")}\n\nReturn the complete JSON again in the same shape with these problems fixed. Keep everything that is already good. Do not add facts, numbers or quotes that are not in the material above.`;
}

/**
 * One model answer, validated against `schema`. A shape miss is sent back to the model once with
 * the exact problems before the next model is tried. With `check`, a valid draft is also checked for
 * quality; if it has issues, one fix-up call gets the draft and the issues, and the fix is kept only
 * if it is valid and has fewer issues. Null means no model answer: the caller uses its template, and
 * the quality log records that it did.
 */
export async function llmJson<T>(
  input: {
    system: string;
    user: string;
    schemaName: string;
    task: LlmTask;
    tier?: LlmTier;
    keepPhrases?: readonly string[];
    /** Quality issues in a valid draft, as short instructions ("title b is 84 characters; keep it under 70"). */
    check?: (value: T) => string[];
  },
  schema: z.ZodType<T>,
): Promise<T | null> {
  const note = (outcome: QualityOutcome, issues: string[] = []) =>
    noteQuality({ task: input.task, schemaName: input.schemaName, outcome, issues });
  if (!llmConfigured()) {
    note("template", ["no model configured"]);
    return null;
  }
  const call = {
    system: input.system,
    schemaName: input.schemaName,
    task: input.task,
    tier: input.tier,
    keepPhrases: input.keepPhrases,
    accept: (value: unknown) => schema.safeParse(value).success,
    explain: (value: unknown) => {
      const parsed = schema.safeParse(value);
      return parsed.success ? "" : describeSchemaIssues(parsed.error);
    },
  };
  let draft: T;
  try {
    const raw = await completeJson<unknown>({ ...call, user: input.user });
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      note("template", ["answer did not match the required shape"]);
      return null;
    }
    draft = parsed.data;
  } catch (error) {
    // A used-up usage pool waits (the stage fails with the limit message, retryable after reset);
    // any other model failure falls back to templates.
    if (error instanceof UsageLimitError) throw error;
    note("template", [error instanceof Error ? error.message : "model call failed"]);
    return null;
  }

  const issues = input.check?.(draft) ?? [];
  if (issues.length === 0) {
    note("ok");
    return draft;
  }
  try {
    const raw = await completeJson<unknown>({ ...call, user: improveUserPrompt(input.user, draft, issues) });
    const parsed = schema.safeParse(raw);
    if (parsed.success) {
      const left = input.check!(parsed.data);
      if (left.length < issues.length) {
        note(left.length === 0 ? "improved" : "kept_with_issues", left);
        return parsed.data;
      }
    }
  } catch (error) {
    if (error instanceof UsageLimitError) throw error;
  }
  // The fix-up was not better: the first valid draft stands.
  note("kept_with_issues", issues);
  return draft;
}
