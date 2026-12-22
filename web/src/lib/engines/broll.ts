import { boundBrollToSections } from "./broll-bound";
import { fallbackBroll } from "./fallback";
import { looksLikeOverclaim } from "./overclaim";
import { engineUserPayload, normalizeTopic } from "./prompt";
import { brollResultSchema, llmJson, looksLikeMayaBoilerplate } from "./schema";
import { scriptShapeFor } from "./script-shape";
import type { BrollDraft, EngineContext } from "./types";
import { noteQuality } from "@/lib/llm/quality-log";

const SYSTEM = `You are the B-roll engine for a channel-aware YouTube production tool (Teal Tool).
Propose 2–4 hero moments, not a whole AI film.
Rules:
- JSON shape: { "moments": [ { "sectionIdx", "kind", "title", "prompt" } ] }
- Mix kind "film" (creator records) and "generate" (short hero clip). At least one of each.
- sectionIdx must match an existing script section idx.
- About THIS topic / selected package. No kanban-board theatre unless that is the topic.
- Keep prompts to a single hero beat (about 8s for generate).
- Do not invent thumbnails. Graphic-only until 3 face refs is allowed to mention.
- When WRITTEN SCRIPT is given, each moment shows what is actually said in its section: the same example, object or claim, not a generic shot. Pick the sections where a visual helps most.
- When RESEARCH is given, a generate shot may show its facts, never invented numbers.
- Default: do not generate the creator's face in kind=generate B-roll. Only include their likeness if allowCreatorFaceInBroll is true. kind=film is the creator recording themselves — that is allowed.`;

function sanitizeMoments(moments: BrollDraft[], topic: string): BrollDraft[] | null {
  const joined = moments.map((item) => `${item.title} ${item.prompt}`).join("\n");
  if (looksLikeMayaBoilerplate(joined, topic)) return null;
  if (looksLikeOverclaim(joined)) return null;
  return moments;
}

function boundMoments(moments: BrollDraft[], ctx: EngineContext): BrollDraft[] {
  const count = ctx.sections?.length ? Math.max(...ctx.sections.map((row) => row.idx)) + 1 : scriptShapeFor(ctx).sectionCount;
  return boundBrollToSections(moments, count);
}

export async function brollEngine(ctx: EngineContext): Promise<BrollDraft[]> {
  const fallback = fallbackBroll(ctx);
  const llm = await llmJson(
    {
      system: SYSTEM,
      user: engineUserPayload(ctx, "broll"),
      schemaName: "brollResult",
      task: "broll",
      tier: ctx.tier,
    },
    brollResultSchema,
  );
  if (!llm) return fallback;
  const sanitized = sanitizeMoments(llm.moments, normalizeTopic(ctx.topic));
  const bounded = sanitized ? boundMoments(sanitized, ctx) : [];
  if (bounded.length > 0) return bounded;
  noteQuality({ task: "broll", schemaName: "brollResult", outcome: "template", issues: ["shots failed the safety filter or pointed at missing sections"] });
  return fallback;
}
