import { z } from "zod";
import { withVoiceBlock } from "../voice/prompt-block.ts";
import { fallbackSections } from "./fallback";
import { looksLikeOverclaim } from "./overclaim";
import { engineUserPayload, normalizeTopic } from "./prompt";
import { llmJson, looksLikeMayaBoilerplate, sectionsResultSchemaFor } from "./schema";
import { scriptShapeFor } from "./script-shape";
import { scriptIssues } from "./quality-checks";
import { noteQuality } from "@/lib/llm/quality-log";
import type { EngineContext, SectionDraft } from "./types";

function scriptSystem(ctx: EngineContext): string {
  const shape = scriptShapeFor(ctx);
  return `You are the script engine for a channel-aware YouTube production tool (Teal Tool).
${shape.instruction}
Rules:
- JSON shape: { "sections": [ { "idx", "startLabel", "estS", "title", "talkingPoints", "fullScript", "visualCue" } ] }
- Exactly ${shape.sectionCount} sections. idx 0..${shape.sectionCount - 1}. startLabel like 00:00, 00:32, 02:10.
- idx 0 is a fully written hook. estS between ${shape.hookMinS} and ${shape.hookMaxS}. Speak it as A-roll. Mention THIS topic.
- Later sections include talkingPoints + fullScript + visualCue + startLabel + estS.
- talkingPoints is one string (not an array of bullets): 2-4 short beats separated by " · ". A summary of the section, never a copy of fullScript.
- fullScript is what the creator says out loud: short spoken sentences, concrete examples, their voice. No "in this video" throat-clearing, no filler, no generic advice.
- When RESEARCH is given, the script is built from it: the hook states its promise, the sections land its key points in order, and its facts and quotes appear where they fit. Never add a number, date or quote that is not in RESEARCH or the creator's notes.
- Script is SPOKEN CONTENT ONLY. Do not put B-roll, camera moves, or editing instructions in fullScript or talkingPoints. Those belong in visualCue at most, and in the Edit Plan elsewhere.
- About THIS topic. Not a Maya-workflow board, handoffs, or "building a system" unless that is the topic.
- If kind is rescue: rewrite packaging/script for a published video, not a next explainer.
- Retention is content. Do not forecast CTR.
- Do not say a package or hook "performs well", "outperforms", or that browse and search CTR are comparable unless the intelligence claims explicitly state both numbers.
${shape.targetWordCount ? `- Aim near ${shape.targetWordCount} spoken words across all sections.` : ""}`;
}

function sanitizeSections(sections: SectionDraft[], topic: string): SectionDraft[] | null {
  const ordered = sections.slice().sort((a, b) => a.idx - b.idx);
  const joined = ordered.map((item) => `${item.title} ${item.talkingPoints} ${item.fullScript}`).join("\n");
  if (looksLikeMayaBoilerplate(joined, topic)) return null;
  if (looksLikeOverclaim(joined)) return null;
  return ordered;
}

/** The creator's voice goes last in the system prompt, so it is the freshest instruction. */
export function withVoice(system: string, ctx: Pick<EngineContext, "voice">): string {
  return withVoiceBlock(system, ctx.voice);
}

function wordsIn(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function spokenWords(sections: Array<Pick<SectionDraft, "fullScript">>): number {
  return sections.reduce((sum, item) => sum + wordsIn(item.fullScript), 0);
}

/** Numbers written in digits ("₹1,500", "3.5", "2026"), normalized for comparison. */
function digitNumbers(text: string): Set<string> {
  return new Set((text.match(/\d[\d,.]*/g) ?? []).map((raw) => raw.replace(/[,.]+$/, "").replace(/,/g, "")));
}

/**
 * A voice rewrite changes wording only: total length within −25% / +30%, no section gutted or
 * doubled, and no number in digits that the first draft didn't have (a new number is a new claim).
 */
export function voicePassKeepsContent(
  before: Array<Pick<SectionDraft, "title" | "talkingPoints" | "fullScript">>,
  after: Array<Pick<SectionDraft, "fullScript">>,
): boolean {
  const total = spokenWords(before);
  const next = spokenWords(after);
  if (total > 0 && (next < total * 0.75 || next > total * 1.3)) return false;
  for (const [index, section] of before.entries()) {
    const was = wordsIn(section.fullScript);
    const now = wordsIn(after[index]?.fullScript ?? "");
    if (was >= 20 && (now < was * 0.5 || now > was * 2)) return false;
  }
  const known = digitNumbers(before.map((item) => `${item.title} ${item.talkingPoints} ${item.fullScript}`).join(" "));
  return [...digitNumbers(after.map((item) => item.fullScript).join(" "))].every((number) => known.has(number));
}

const voicePassSchemaFor = (count: number) =>
  z.object({
    sections: z
      .array(z.object({ idx: z.number().int().min(0).max(12), fullScript: z.string().trim().min(1).max(6000) }))
      .length(count),
  });

/**
 * Best mode's voice pass: the written script's spoken lines, rewritten in the creator's voice.
 * Same sections, facts and order, about the same length; titles, talking points, timing and cues
 * are untouched. Anything off and the first draft stands.
 */
export async function voicePass(ctx: EngineContext, sections: SectionDraft[]): Promise<SectionDraft[]> {
  if (!ctx.voice?.block || sections.length === 0) return sections;
  const system = withVoice(
    `You are a script editor. The script you get is right in content but may sound generic. Rewrite each section's fullScript so the creator described below could read it to camera as their own words: their language mix, rhythm, word choice and energy.
Return JSON { "sections": [ { "idx", "fullScript" } ] } with the same ${sections.length} sections and idx values.
Change how it is said, not what is said: keep every fact, number, name and example, and the order of points. Add no claims, numbers or quotes. Leave lines that already sound like them alone. Keep each section within about 15% of its current length. Spoken words only, no stage directions.`,
    ctx,
  );
  const draft = sections.map(({ idx, title, fullScript }) => ({ idx, title, fullScript }));
  const llm = await llmJson(
    {
      system,
      user: `Topic: ${normalizeTopic(ctx.topic)}\nScript to rewrite:\n${JSON.stringify({ sections: draft })}`,
      schemaName: "voicePass",
      task: "script",
      tier: ctx.tier,
      keepPhrases: ctx.voice.keepPhrases,
    },
    voicePassSchemaFor(sections.length),
  );
  if (!llm) return sections;
  const byIdx = new Map(llm.sections.map((item) => [item.idx, item.fullScript]));
  if (byIdx.size !== sections.length || sections.some((item) => !byIdx.has(item.idx))) return sections;
  const rewritten = sections.map((item) => ({ ...item, fullScript: byIdx.get(item.idx)! }));
  if (!voicePassKeepsContent(sections, rewritten)) return sections;
  return sanitizeSections(rewritten, normalizeTopic(ctx.topic)) ?? sections;
}

export async function scriptEngine(ctx: EngineContext): Promise<SectionDraft[]> {
  const shape = scriptShapeFor(ctx);
  const fallback = fallbackSections(ctx);
  const llm = await llmJson(
    {
      system: withVoice(scriptSystem(ctx), ctx),
      user: engineUserPayload(ctx, "script"),
      schemaName: "sectionsResult",
      task: "script",
      tier: ctx.tier,
      keepPhrases: ctx.voice?.keepPhrases,
      check: (value) => scriptIssues(value.sections, { targetWordCount: shape.targetWordCount, research: ctx.research }),
    },
    sectionsResultSchemaFor(shape.sectionCount, shape.hookMinS, shape.hookMaxS),
  );
  if (!llm) return fallback;
  const sanitized = sanitizeSections(llm.sections, normalizeTopic(ctx.topic));
  if (!sanitized || sanitized.length !== shape.sectionCount) {
    noteQuality({ task: "script", schemaName: "sectionsResult", outcome: "template", issues: ["script failed the safety filter"] });
    return fallback;
  }
  return ctx.voicePolish ? voicePass(ctx, sanitized) : sanitized;
}
