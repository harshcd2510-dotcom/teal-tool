import { z } from "zod";
import type { LlmTier } from "@/lib/llm/types";
import { buildKitPack } from "@/lib/videos/package-builders";
import type { KitPack } from "@/lib/videos/production-package";
import { chaptersFromSections, publishSources, type PublishSection } from "@/lib/videos/publish";
import { looksLikeOverclaim } from "./overclaim";
import { llmJson } from "./schema";
import { kitIssues } from "./quality-checks";
import { noteQuality } from "@/lib/llm/quality-log";

/**
 * Kit engine: a description written for viewers from the Research and the Script's shape, never the
 * script pasted in. Chapters and real source links are added by code, not by the model.
 */

export const kitResultSchema = z.object({
  description: z.string().trim().min(80).max(3000),
  tags: z.array(z.string().trim().min(2).max(40)).min(3).max(15),
});

export type KitResult = z.infer<typeof kitResultSchema>;

const SYSTEM = `You write the YouTube description and tags for a finished video.
Rules:
- JSON shape: { "description": "...", "tags": ["..."] }
- The first two lines are what shows above "more": a hook that makes the right viewer click, with the main search phrase said naturally. Then one short paragraph on what they will learn or see. Then an "In this video:" list of 3-6 bullets ("• ...").
- Write for viewers, in the creator's voice. Specific to this video, built from its research and sections.
- NEVER paste or paraphrase the script line by line. Never start with the title.
- No chapters, no timestamps and no links: those are added separately. At most three hashtags, at the very end, only if natural.
- tags: 8-15 phrases people actually type into YouTube search for this video. Lowercase. No "#".
- No view, CTR or growth promises.
- When CREATOR LANGUAGE is given, write the description in that language and use the tags their viewers would type (often a mix of that language and English).
- When CREATOR is given, the description sounds like that creator talking to their own audience.`;

const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);

/**
 * The first run of 10+ consecutive script words the description repeats, or null. A run that is also
 * in `shared` (the Research the script was written from) is a fact both quote, not copied script.
 */
export function copiedScriptRun(description: string, sections: PublishSection[], shared = ""): string | null {
  const desc = ` ${words(description).join(" ")} `;
  const common = ` ${words(shared).join(" ")} `;
  for (const section of sections) {
    const w = words(section.fullScript);
    for (let i = 0; i + 10 <= w.length; i += 5) {
      const run = w.slice(i, i + 10).join(" ");
      if (desc.includes(` ${run} `) && !common.includes(` ${run} `)) return run;
    }
  }
  return null;
}

/** True when the description reuses a run of 10+ consecutive script words (it copied the script). */
export function copiesScript(description: string, sections: PublishSection[], shared = ""): boolean {
  return copiedScriptRun(description, sections, shared) != null;
}

function composeDescription(body: string, chapters: string, sources: string): string {
  const parts = [body.trim()];
  if (chapters) parts.push("", "Chapters", chapters);
  if (sources) parts.push("", "Sources", sources);
  return parts.join("\n");
}

export async function kitEngine(input: {
  title: string;
  topic: string;
  sections: PublishSection[];
  sourceUrl?: string | null;
  includePublishSources: boolean;
  /** Research digest and promise: the description sells what Research found. */
  research?: string;
  promise?: string | null;
  sourceUrls?: readonly string[];
  tier?: LlmTier;
  /** Who the creator is (see `creatorBrief`), including their language. */
  creator?: string | null;
}): Promise<KitPack> {
  const base = buildKitPack({
    title: input.title,
    topic: input.topic,
    sections: input.sections,
    sourceUrl: input.sourceUrl,
    includePublishSources: input.includePublishSources,
    summary: input.promise,
    sourceUrls: input.sourceUrls,
  });
  const outline = input.sections
    .map((section) => `- ${section.title}: ${section.talkingPoints.replace(/\s+/g, " ").slice(0, 240)}`)
    .join("\n");
  const llm = await llmJson(
    {
      system: SYSTEM,
      user: [
        input.creator?.trim() ? `CREATOR:\n${input.creator.trim().slice(0, 3000)}` : "",
        `Title: ${input.title}`,
        `Topic: ${input.topic.slice(0, 1500)}`,
        input.research?.trim() ? `Research:\n${input.research.trim()}` : "",
        `Sections (outline only):\n${outline}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      schemaName: "kitResult",
      task: "kit",
      tier: input.tier,
      check: (value) => [
        ...kitIssues(value, input.title),
        ...((run) => (run ? [`the description repeats the script word for word ("${run}…"); say it in new words for viewers`] : []))(
          copiedScriptRun(value.description, input.sections, input.research),
        ),
      ],
    },
    kitResultSchema,
  );
  if (!llm) return base;
  if (copiesScript(llm.description, input.sections, input.research) || looksLikeOverclaim(llm.description)) {
    noteQuality({ task: "kit", schemaName: "kitResult", outcome: "template", issues: ["description copied the script or overclaimed"] });
    return base;
  }
  const body = llm.description
    .split("\n")
    .filter((line) => !/^\s*\d{1,2}:\d{2}/.test(line) && !/https?:\/\//.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
  const extraUrls = [...new Set([input.sourceUrl?.trim(), ...(input.sourceUrls ?? [])].filter((url): url is string => Boolean(url)))];
  const sources = input.includePublishSources ? publishSources({ topic: input.topic, extraUrls }) : "";
  const tags = [...new Set(llm.tags.map((tag) => tag.replace(/^#/, "").toLowerCase().trim()).filter(Boolean))].slice(0, 15);
  return {
    ...base,
    description: composeDescription(body, chaptersFromSections(input.sections), sources),
    tags: tags.length ? tags : base.tags,
  };
}
