import { z } from "zod";
import { completeJson, llmConfigured } from "@/lib/llm";
import {
  askEditPlanSchema,
  askKitSchema,
  askPackClipSchema,
  askPackCoreSchema,
  askPackThumbSchema,
  askResearchSchema,
  askSectionSchema,
  askTitleSchema,
  stripForecastLanguage,
} from "@/lib/engines/schema";
import type { AskTarget, AskTargetContext } from "./ask-target.ts";
import type { EditPlan, KitPack, ResearchPack } from "./production-package.ts";
import { looksSpoken } from "./ask-local.ts";
import type { PackRewrite } from "./ask-local.ts";
import { jsonForAskPrompt } from "./ask-prompt-json.ts";
import { withVoiceBlock, type VoicePrompt } from "../voice/prompt-block.ts";

export type { AskTarget, AskTab, AskTargetContext } from "./ask-target.ts";
export { resolveAskTarget, askScopeGuidance, tabAllowsIntent } from "./ask-target.ts";
export {
  decideAskTurn,
  proposalFromIntent,
  proposalStateForVideo,
  type AskCrossStageProposal,
} from "./ask-cross-stage.ts";
export {
  emptyKitPack,
  emptyResearchPack,
  localEditRewrite,
  localKitRewrite,
  localPackRewrite,
  localResearchRewrite,
  quietTitle,
  rewriteHookLocal,
  tightenProse,
  type PackRewrite,
} from "./ask-local.ts";

function kitPromptPayload(kit: KitPack) {
  return {
    title: kit.title,
    description: kit.description,
    tags: kit.tags.slice(0, 16),
    chapters: kit.chapters,
    checklist: kit.checklist.slice(0, 12),
  };
}

const askTargetSchema = z.object({
  kind: z.enum(["title", "hook", "section", "pack", "research", "edit_plan", "kit", "thumbnail"]),
  idx: z.number().int().min(1).max(12).nullable().optional(),
});

export async function classifyAskTarget(
  prompt: string,
  context: AskTargetContext = {},
): Promise<AskTarget | null> {
  if (!llmConfigured()) return null;
  try {
    const raw = await completeJson<unknown>({
      system:
        'Pick the smallest change that satisfies the instruction. Return JSON { "kind": "title" | "hook" | "section" | "pack" | "research" | "edit_plan" | "kit" | "thumbnail", "idx": number|null }. idx only when kind is section. Use pack only when title+hook+script must change together. Use research/edit_plan/kit when the instruction is only about that artifact. Do not rewrite the script for an edit-plan request. Do not invent CTR.',
      user: [
        context.tab ? `Active workspace tab: ${context.tab}` : "",
        context.videoKind ? `Video kind: ${context.videoKind}` : "",
        `Instruction: ${prompt}`,
      ]
        .filter(Boolean)
        .join("\n"),
      schemaName: "askTarget",
      task: "ask_classify",
      tier: "instant",
    });
    const parsed = askTargetSchema.safeParse(raw);
    if (!parsed.success) return null;
    if (context.videoKind === "rescue" && parsed.data.kind !== "title" && parsed.data.kind !== "pack" && parsed.data.kind !== "thumbnail") {
      return { kind: "title" };
    }
    if (parsed.data.kind === "section") {
      return { kind: "section", idx: parsed.data.idx ?? 2 };
    }
    return { kind: parsed.data.kind };
  } catch {
    return null;
  }
}

export async function llmTitleRewrite(input: {
  prompt: string;
  topic: string;
  title: string;
  /** The Research promise the whole pack sells; the new title must still sell it. */
  promise?: string | null;
  /** The opening of the hook: the title must stay a promise the hook keeps. */
  hook?: string | null;
  /** The other title options, so the rewrite does not collapse into one of them. */
  otherTitles?: string[];
  /** The creator's language for written copy (voice profile). */
  copy?: string | null;
}): Promise<string | null> {
  if (!llmConfigured()) return null;
  try {
    const raw = await completeJson<unknown>({
      system: [
        'Rewrite only this YouTube title. Return JSON { "title": "..." }. About THIS topic. No CTR forecast. Less clickbait if asked. Do not change other blocks unless the instruction requires it.',
        `Keep it under 70 characters. It must still sell the video's promise and be a promise the hook keeps. Write it the way a person would, specific and concrete.`,
        input.copy ?? "",
      ]
        .filter(Boolean)
        .join("\n"),
      user: [
        `Topic: ${input.topic}`,
        input.promise ? `Promise of this video (from its Research): ${input.promise}` : "",
        input.hook ? `The hook opens: ${input.hook.replace(/\s+/g, " ").slice(0, 300)}` : "",
        input.otherTitles?.length ? `Other title options (do not copy them): ${input.otherTitles.join(" | ")}` : "",
        `Current title: ${input.title}`,
        `Instruction: ${input.prompt}`,
      ]
        .filter(Boolean)
        .join("\n"),
      schemaName: "askTitle",
      task: "ask_rewrite",
      tier: "instant",
    });
    const parsed = askTitleSchema.safeParse(raw);
    return parsed.success ? parsed.data.title : null;
  } catch {
    return null;
  }
}

export async function llmSectionRewrite(input: {
  prompt: string;
  topic: string;
  packageTitle: string;
  idx: number;
  title: string;
  talkingPoints: string;
  fullScript: string;
  isHook: boolean;
  /** The creator's writing voice, when Identity → Voice is on for this Video. */
  voice?: VoicePrompt | null;
  /** The sections around this one, so the rewrite flows into them instead of repeating them. */
  before?: { title: string; talkingPoints: string } | null;
  after?: { title: string; talkingPoints: string } | null;
  /** The Research digest: the only source of facts, numbers and quotes for the rewrite. */
  research?: string | null;
}): Promise<{ talkingPoints: string; fullScript: string } | null> {
  if (!llmConfigured()) return null;
  try {
    const raw = await completeJson<unknown>({
      system: withVoiceBlock(
        input.isHook
          ? 'Rewrite this hook. Return JSON { "talkingPoints": "...", "fullScript": "..." }. fullScript is spoken A-roll, about 20–30s. About THIS topic. Stay on this Video pack.'
          : 'Rewrite this section talkingPoints and fullScript. Return JSON { "talkingPoints": "...", "fullScript": "..." }. About THIS topic. Stay on this Video pack.',
        input.voice,
      ),
      keepPhrases: input.voice?.keepPhrases,
      user: [
        `Topic: ${input.topic}`,
        `Package title: ${input.packageTitle}`,
        input.research?.trim()
          ? `RESEARCH for this video (use only its facts, numbers and quotes; never add one that is not here or in the current script):\n${input.research.trim()}`
          : "Add no facts, numbers or quotes that are not already in the current script.",
        input.before ? `Section before this one (${input.before.title}): ${input.before.talkingPoints}` : "",
        input.after ? `Section after this one (${input.after.title}): ${input.after.talkingPoints} — flow into it; do not repeat it.` : "",
        `Section idx: ${input.idx} (${input.title})`,
        `Current talkingPoints: ${input.talkingPoints}`,
        `Current fullScript: ${input.fullScript}`,
        `Instruction: ${input.prompt}`,
      ]
        .filter(Boolean)
        .join("\n"),
      schemaName: "askSection",
      task: "ask_rewrite",
      tier: "instant",
    });
    const parsed = askSectionSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export type LlmPackRewriteInput = {
  prompt: string;
  topic: string;
  title: string;
  sections: Array<{ idx: number; title: string; talkingPoints: string; fullScript: string; locked: boolean }>;
  packages?: Array<{ slot: "a" | "b" | "c"; title: string; thumbSpecJson: unknown }>;
  moments?: Array<{ id: string; title: string; prompt: string; clipSpecJson: unknown }>;
  /** Context chip brief (≤ 5 channels, ≤ 12 videos, public data). */
  context?: string;
  /** The creator's writing voice, when Identity → Voice is on for this Video. */
  voice?: VoicePrompt | null;
};

export type LlmPackRewriteResult = {
  title: string;
  sections: PackRewrite["sections"];
  thumbnails?: PackRewrite["thumbnails"];
  clips?: PackRewrite["clips"];
};

function mergeThumbSpec(
  existing: unknown,
  item: {
    promise: string;
    composition: string;
    textOnThumb: string;
    identity?: "graphic_only" | "face_ready";
    genInstructions: string;
  },
): Record<string, unknown> {
  const row = asRecord(existing) ?? {};
  return {
    ...row,
    promise: stripForecastLanguage(item.promise),
    composition: item.composition,
    textOnThumb: item.textOnThumb.slice(0, 48),
    ...(item.identity ? { identity: item.identity } : {}),
    genInstructions: stripForecastLanguage(item.genInstructions),
    renderStatus: "deferred",
  };
}

/** Overlay LLM visual specs onto the local rewrite. Missing/invalid LLM fields keep local specs. */
export function overlayPackVisuals(
  local: Pick<PackRewrite, "thumbnails" | "clips">,
  llm: Pick<LlmPackRewriteResult, "thumbnails" | "clips">,
): Pick<PackRewrite, "thumbnails" | "clips"> {
  const bySlot = new Map((llm.thumbnails ?? []).map((item) => [item.slot, item]));
  const byId = new Map((llm.clips ?? []).map((item) => [item.id, item]));
  return {
    thumbnails: local.thumbnails.map((item) => bySlot.get(item.slot) ?? item),
    clips: local.clips.map((item) => byId.get(item.id) ?? item),
  };
}

export function packRewriteFromLlmRaw(raw: unknown, input: LlmPackRewriteInput): LlmPackRewriteResult | null {
  const parsed = askPackCoreSchema.safeParse(raw);
  if (!parsed.success) return null;
  const byIdx = new Map(parsed.data.sections.map((section) => [section.idx, section]));
  const sections = input.sections.map((section) => {
    if (section.locked) {
      return { idx: section.idx, talkingPoints: section.talkingPoints, fullScript: section.fullScript };
    }
    const next = byIdx.get(section.idx);
    if (!next) {
      return { idx: section.idx, talkingPoints: section.talkingPoints, fullScript: section.fullScript };
    }
    return {
      idx: section.idx,
      talkingPoints: stripForecastLanguage(next.talkingPoints),
      fullScript: stripForecastLanguage(next.fullScript),
    };
  });

  const row = asRecord(raw);
  let thumbnails: PackRewrite["thumbnails"] | undefined;
  let clips: PackRewrite["clips"] | undefined;

  const thumbsParsed = z.array(askPackThumbSchema).min(1).max(3).safeParse(row?.thumbnails);
  if (thumbsParsed.success && input.packages?.length) {
    const existing = new Map(input.packages.map((pkg) => [pkg.slot, pkg.thumbSpecJson]));
    const converted = thumbsParsed.data
      .filter((item) => existing.has(item.slot))
      .map((item) => ({
        slot: item.slot,
        spec: mergeThumbSpec(existing.get(item.slot), item),
      }));
    if (converted.length > 0) thumbnails = converted;
  }

  const clipsParsed = z.array(askPackClipSchema).min(1).max(8).safeParse(row?.clips);
  if (clipsParsed.success && input.moments?.length) {
    const existing = new Map(input.moments.map((moment) => [moment.id, moment.clipSpecJson]));
    const converted = clipsParsed.data
      .filter((item) => existing.has(item.id))
      .map((item) => {
        const prev = asRecord(existing.get(item.id)) ?? {};
        const title = stripForecastLanguage(item.title).slice(0, 80);
        const prompt = stripForecastLanguage(item.prompt).slice(0, 600);
        return {
          id: item.id,
          title,
          prompt,
          spec: {
            ...prev,
            title,
            prompt,
            renderStatus: "deferred",
          },
        };
      });
    if (converted.length > 0) clips = converted;
  }

  return { title: stripForecastLanguage(parsed.data.title), sections, thumbnails, clips };
}

export async function llmPackRewrite(input: LlmPackRewriteInput): Promise<LlmPackRewriteResult | null> {
  if (!llmConfigured()) return null;
  const unlocked = input.sections.filter((section) => !section.locked);
  try {
    const raw = await completeJson<unknown>({
      system: withVoiceBlock(
        'Edit this YouTube production pack together. Return JSON { "title": "...", "sections": [{ "idx", "talkingPoints", "fullScript" }], "thumbnails": [{ "slot", "promise", "composition", "textOnThumb", "identity", "genInstructions" }], "clips": [{ "id", "title", "prompt" }] }. Only unlocked sections are provided — do not invent locked idx values. idx 0 is spoken A-roll hook. About THIS topic. No CTR forecast. Coordinated: title, hook, script, thumbnail specs, and clip specs must agree. Spoken content only — no B-roll or camera direction in fullScript. Thumbnail and clip fields are specs only — do not generate files. Do not put the creator face in B-roll unless already opted in. Omit thumbnails or clips rather than inventing slots or ids.',
        input.voice,
      ),
      keepPhrases: input.voice?.keepPhrases,
      user: [
        `Topic: ${input.topic}`,
        `Current title: ${input.title}`,
        `Unlocked sections: ${jsonForAskPrompt(
          unlocked.map(({ idx, title, talkingPoints, fullScript }) => ({ idx, title, talkingPoints, fullScript })),
        )}`,
        input.packages?.length
          ? `Current thumbnails: ${jsonForAskPrompt(
              input.packages.map((pkg) => ({ slot: pkg.slot, title: pkg.title, spec: pkg.thumbSpecJson ?? null })),
            )}`
          : "",
        input.moments?.length
          ? `Current clips: ${jsonForAskPrompt(
              input.moments.map((moment) => ({
                id: moment.id,
                title: moment.title,
                prompt: moment.prompt,
                spec: moment.clipSpecJson ?? null,
              })),
            )}`
          : "",
        input.context ? `${input.context}` : "",
        `Instruction: ${input.prompt}`,
      ]
        .filter(Boolean)
        .join("\n"),
      schemaName: "askPack",
      task: "ask_pack",
      tier: "instant",
    });
    return packRewriteFromLlmRaw(raw, input);
  } catch {
    return null;
  }
}

const BACKGROUND = "Teal’s background knowledge";

/**
 * Keeps only research edits that are grounded: the source must be one the video already holds (by
 * label or URL), or background knowledge for plain explanation. A stat, quote or anything with a
 * number or date on background knowledge is exactly the invented fact Research refuses.
 */
export function groundResearchEdit(
  items: Array<{ type: ResearchPack["usefulMaterial"][number]["type"]; content: string; source: string }>,
  pack: Pick<ResearchPack, "sources" | "usefulMaterial">,
): ResearchPack["usefulMaterial"] {
  const known = new Map<string, { label: string; url?: string }>();
  for (const row of pack.sources) {
    known.set(row.label.trim().toLowerCase(), row);
    if (row.url) known.set(row.url.trim().toLowerCase(), row);
  }
  for (const row of pack.usefulMaterial) {
    if (row.source) known.set(row.source.trim().toLowerCase(), { label: row.source, url: row.url });
  }
  const out: ResearchPack["usefulMaterial"] = [];
  for (const item of items) {
    const key = item.source.trim().toLowerCase();
    const hit = known.get(key);
    const background = !hit && /background|general knowledge/i.test(item.source);
    if (!hit && !background) continue;
    if (!hit && (item.type === "Stat" || item.type === "Quote" || /\d/.test(item.content))) continue;
    out.push({
      type: item.type,
      content: item.content,
      source: hit ? hit.label : BACKGROUND,
      ...(hit?.url ? { url: hit.url } : {}),
    });
  }
  return out;
}

export async function llmResearchRewrite(input: {
  prompt: string;
  topic: string;
  pack: ResearchPack;
  /** Context chip brief (public data); never a source by itself. */
  context?: string;
}): Promise<ResearchPack | null> {
  if (!llmConfigured()) return null;
  try {
    const raw = await completeJson<unknown>({
      system:
        'Update this research tray only. Return JSON { "usefulMaterial": [{ "type": "Fact"|"Quote"|"Stat"|"Story"|"Counterpoint", "content", "source" }], "sources": [{ "label", "url"? }] }. Do not invent quotes or stats without a source. Prefer adding sourced items. Keep existing material unless the instruction replaces it. Do not write a script.\nsource must be the label of one of the KNOWN SOURCES, or "Teal’s background knowledge" for general explanation. A Stat, a Quote, or anything with a number or date needs a KNOWN SOURCE; leave it out otherwise. Never write a URL that is not in KNOWN SOURCES.',
      user: [
        `Topic: ${input.topic}`,
        input.pack.brief?.promise ? `Promise of this video: ${input.pack.brief.promise}` : "",
        `KNOWN SOURCES: ${jsonForAskPrompt(input.pack.sources, 16)}`,
        `Current usefulMaterial: ${jsonForAskPrompt(input.pack.usefulMaterial, 12)}`,
        input.context ?? "",
        `Instruction: ${input.prompt}`,
      ]
        .filter(Boolean)
        .join("\n"),
      schemaName: "askResearch",
      task: "ask_rewrite",
      tier: "instant",
    });
    const parsed = askResearchSchema.safeParse(raw);
    if (!parsed.success) return null;
    const existing = input.pack.usefulMaterial;
    const incoming = groundResearchEdit(parsed.data.usefulMaterial, input.pack);
    if (incoming.length === 0) return null;
    return {
      ...input.pack,
      usefulMaterial: [...existing, ...incoming].slice(0, 24),
      // Sources come from Research's own search; an edit cannot add a page nobody read.
      sources: input.pack.sources,
    };
  } catch {
    return null;
  }
}

export async function llmEditRewrite(input: {
  prompt: string;
  topic: string;
  plan: EditPlan;
  /** The script outline, so rows point at what is actually said. */
  sections?: Array<{ idx: number; title: string; talkingPoints: string }>;
}): Promise<EditPlan | null> {
  if (!llmConfigured()) return null;
  try {
    const raw = await completeJson<unknown>({
      system:
        'Update this Edit Plan only. Return JSON { "rows": [{ "timeLabel", "beat", "speakRef", "onScreen", "capture", "resources", "motionCue" }] }. Execution plan: timing, spoken reference pointer, on-screen, capture/B-roll, motion. Do NOT write spoken dialogue. speakRef must stay a pointer to Script, not new lines. Do not invent CTR.',
      user: [
        `Topic: ${input.topic}`,
        input.sections?.length
          ? `Script outline (rows illustrate what is said here):\n${input.sections.map((row) => `- ${row.idx} · ${row.title}: ${row.talkingPoints.replace(/\s+/g, " ").slice(0, 240)}`).join("\n")}`
          : "",
        `Current rows: ${jsonForAskPrompt(input.plan.rows, 16)}`,
        `Instruction: ${input.prompt}`,
      ]
        .filter(Boolean)
        .join("\n"),
      schemaName: "askEditPlan",
      task: "ask_rewrite",
      tier: "instant",
    });
    const parsed = askEditPlanSchema.safeParse(raw);
    if (!parsed.success) return null;
    return {
      rows: parsed.data.rows.map((row) => ({
        timeLabel: row.timeLabel,
        beat: row.beat,
        speakRef: row.speakRef.startsWith("→") ? row.speakRef : `→ Script · ${row.beat}`,
        onScreen: looksSpoken(row.onScreen) ? row.onScreen.slice(0, 80) : row.onScreen,
        capture: looksSpoken(row.capture) ? "A-roll" : row.capture,
        resources: row.resources ?? "",
        motionCue: row.motionCue ?? "Static A-roll hold",
      })),
    };
  } catch {
    return null;
  }
}

export async function llmKitRewrite(input: {
  prompt: string;
  topic: string;
  kit: KitPack;
  /** The Research digest: what the description may claim. */
  research?: string | null;
  /** The creator's language for written copy (voice profile). */
  copy?: string | null;
}): Promise<KitPack | null> {
  if (!llmConfigured()) return null;
  try {
    const raw = await completeJson<unknown>({
      system: [
        'Update this YouTube publish kit only. Return JSON { "description"?, "tags"?, "chapters"?, "checklist"? }. Do not invent CTR, lift, or fake sources. Do not rewrite the spoken script.',
        "Tags are phrases people actually search for this video. The description claims only what the Research supports.",
        input.copy ?? "",
      ]
        .filter(Boolean)
        .join("\n"),
      user: [
        `Topic: ${input.topic}`,
        input.research?.trim() ? `Research:\n${input.research.trim()}` : "",
        `Current kit: ${jsonForAskPrompt(kitPromptPayload(input.kit))}`,
        `Instruction: ${input.prompt}`,
      ]
        .filter(Boolean)
        .join("\n"),
      schemaName: "askKit",
      task: "ask_rewrite",
      tier: "instant",
    });
    const parsed = askKitSchema.safeParse(raw);
    if (!parsed.success) return null;
    return {
      ...input.kit,
      description: parsed.data.description ? stripForecastLanguage(parsed.data.description) : input.kit.description,
      tags: parsed.data.tags?.length ? parsed.data.tags.map((tag) => stripForecastLanguage(tag)).slice(0, 16) : input.kit.tags,
      chapters: parsed.data.chapters ?? input.kit.chapters,
      checklist: parsed.data.checklist?.length ? parsed.data.checklist : input.kit.checklist,
    };
  } catch {
    return null;
  }
}

