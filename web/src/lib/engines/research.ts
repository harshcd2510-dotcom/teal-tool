import { z } from "zod";
import { webResearch, type WebResearch } from "@/lib/research/web-search";
import { oneLinePromise } from "@/lib/videos/package-builders";
import type { ContextAttachment, ResearchPack, UsefulMaterialItem } from "@/lib/videos/production-package";
import { joinLlmText } from "./llm-text";
import { llmJson } from "./schema";
import type { LlmTier } from "@/lib/llm/types";
import { researchIssues } from "./quality-checks";

/**
 * Research engine: real research the creator can read, and the brief the
 * Thumbnail and Script are written from. Web links come only from the web search results;
 * the model cites them by number and never writes a URL itself.
 */

const text = (min: number, max: number) =>
  z
    .unknown()
    .transform((value) => joinLlmText(value))
    .pipe(z.string().trim().min(min).max(max));
const list = (min: number, max: number, count: number) =>
  z
    .array(z.unknown())
    .optional()
    .default([])
    .transform((rows) => rows.map((row) => joinLlmText(row)).filter((row) => row.length >= min && row.length <= max).slice(0, count));
const sourceRef = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((value) => {
    const n = typeof value === "string" ? Number.parseInt(value.replace(/\D/g, ""), 10) : value;
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  });

export const researchResultSchema = z.object({
  promise: text(4, 200),
  angle: z.unknown().optional().transform((value) => joinLlmText(value).slice(0, 300)),
  audience: z.unknown().optional().transform((value) => joinLlmText(value).slice(0, 200)),
  summary: list(20, 900, 4),
  keyPoints: list(4, 280, 6),
  facts: z
    .array(
      z.object({
        type: z.enum(["Fact", "Stat", "Story", "Counterpoint"]).catch("Fact"),
        content: text(8, 600),
        source: sourceRef,
      }),
    )
    .optional()
    .default([])
    .transform((rows) => rows.slice(0, 10)),
  quotes: z
    .array(z.object({ text: text(8, 400), who: text(2, 120), source: sourceRef }))
    .optional()
    .default([])
    .transform((rows) => rows.slice(0, 5)),
  viewerQuestions: list(6, 220, 6),
  angles: list(6, 260, 4),
});

export type ResearchResult = z.infer<typeof researchResultSchema>;

type NumberedSource = { n: number; label: string; url?: string; snippet?: string; kind: "web" | "link" | "file" };

const SYSTEM = `You are Teal's research desk. Before a creator writes or films, you give them research they can read in two minutes and use on camera.
The Thumbnail and the Script are written from your research, so the promise and angle you choose are the ones the whole video delivers.
Rules:
- JSON shape: { "promise", "angle", "audience", "summary": [], "keyPoints": [], "facts": [ { "type", "content", "source" } ], "quotes": [ { "text", "who", "source" } ], "viewerQuestions": [], "angles": [] }
- promise: ONE line under 100 characters: what the viewer walks away with. Never repeat the creator's prompt back.
- angle: one sentence: the specific take that makes this video worth watching over what already exists.
- audience: who it is for, specifically. "" if you cannot be specific.
- summary: 2-4 short paragraphs that teach the topic so the creator understands it well enough to explain it. Teach the subject; do not describe the video.
- keyPoints: the 3-6 points the video must land, in the order they should land.
- facts: concrete facts, numbers, dates, examples, stories or counterpoints. type is Fact, Stat, Story or Counterpoint. source is the number of the numbered source that contains it, or null.
- A number, statistic or date needs a numbered source. Never state one from memory.
- quotes: short lines real people said, only from a numbered source, with who said it.
- viewerQuestions: questions real viewers ask about this, only ones the script should answer.
- angles: other takes worth considering, only if they are genuinely different.
- Leave a list empty when you have nothing useful for it. Every item must be specific to THIS topic: no generic YouTube advice, no restating the prompt, no filler.
- Never invent a source, a URL, a quote or a statistic. Never write URLs; cite by number.
- When a CREATOR section is given, fit the research to that creator: the promise, angle and audience suit their channel and the people who already watch them, and the angle avoids what they have already made. Write in the creator's language when CREATOR LANGUAGE is given. Their channel is context, never a source for facts.`;

function numberedSources(input: {
  web: WebResearch | null;
  sourceUrl?: string | null;
  contextAttachments: ContextAttachment[];
}): NumberedSource[] {
  const out: NumberedSource[] = [];
  for (const cite of input.web?.citations ?? []) {
    out.push({ n: out.length + 1, label: cite.title, url: cite.url, snippet: cite.snippet, kind: "web" });
  }
  const link = input.sourceUrl?.trim();
  if (link && !out.some((row) => row.url === link)) out.push({ n: out.length + 1, label: "Your link", url: link, kind: "link" });
  for (const file of input.contextAttachments) {
    if (file.textExcerpt) {
      out.push({ n: out.length + 1, label: `Your file · ${file.filename}`, snippet: file.textExcerpt.slice(0, 1500), kind: "file" });
    }
  }
  return out;
}

export function researchUserPayload(input: {
  topic: string;
  notes?: string | null;
  format: string;
  length: string;
  sources: NumberedSource[];
  webNotes?: string | null;
  relatedTitles: string[];
  libraryNotes: string[];
  voice: string[];
  /** Who the creator is: Identity cards, channel facts or public profile, and their language. */
  creator?: string | null;
}): string {
  const lines = [
    input.creator?.trim() ? `CREATOR (who this video is for and by):\n${input.creator.trim().slice(0, 4000)}` : "",
    `Creator's idea: ${input.topic.trim().slice(0, 3000)}`,
    input.notes?.trim() ? `Creator's notes:\n${input.notes.trim().slice(0, 3000)}` : "",
    `Format: ${input.format} · length: ${input.length}`,
    input.relatedTitles.length
      ? `Videos the creator or their Library already has on this (do not repeat them; find the gap):\n${input.relatedTitles.map((t) => `- ${t}`).join("\n")}`
      : "",
    input.libraryNotes.length ? `Library references the creator attached:\n${input.libraryNotes.map((t) => `- ${t}`).join("\n")}` : "",
    input.voice.length ? `How the creator speaks (from their captions):\n${input.voice.map((t) => `- ${t}`).join("\n")}` : "",
    input.webNotes?.trim() ? `Web research notes (from the numbered web sources):\n${input.webNotes.trim()}` : "No web search ran: do not state numbers, dates or quotes unless a numbered source below has them.",
    input.sources.length
      ? `Numbered sources:\n${input.sources
          .map((row) => `[${row.n}] ${row.label}${row.snippet ? `\n${row.snippet}` : ""}`)
          .join("\n\n")}`
      : "Numbered sources: none.",
  ];
  return lines.filter(Boolean).join("\n\n");
}

/** Model answer + numbered sources → the Research the creator reads. Drops uncited stats and quotes. */
export function mergeResearch(base: ResearchPack, result: ResearchResult, sources: NumberedSource[]): ResearchPack {
  const byN = new Map(sources.map((row) => [row.n, row]));
  const used = new Set<number>();
  const material: UsefulMaterialItem[] = [];
  for (const fact of result.facts) {
    const src = fact.source != null ? byN.get(fact.source) : undefined;
    // A statistic without a source we actually hold is exactly the invented number we refuse.
    if (!src && (fact.type === "Stat" || /\d{2,}|\d+(\.\d+)?\s?%/.test(fact.content))) continue;
    if (src) used.add(src.n);
    material.push({
      type: fact.type,
      content: fact.content,
      source: src ? src.label : "Teal’s background knowledge",
      ...(src?.url ? { url: src.url } : {}),
    });
  }
  for (const quote of result.quotes) {
    const src = quote.source != null ? byN.get(quote.source) : undefined;
    if (!src) continue;
    used.add(src.n);
    material.push({
      type: "Quote",
      content: `“${quote.text.replace(/^["“”']+|["“”']+$/g, "")}” — ${quote.who}`,
      source: src.label,
      ...(src.url ? { url: src.url } : {}),
    });
  }

  const sourceRows: ResearchPack["sources"] = [];
  const seen = new Set<string>();
  const push = (label: string, url?: string) => {
    const key = url ?? label;
    if (seen.has(key)) return;
    seen.add(key);
    sourceRows.push({ label, url });
  };
  // Cited web sources first, then the other pages the search read, then the base links.
  for (const row of sources) if (row.url && used.has(row.n)) push(row.label, row.url);
  for (const row of sources) if (row.url && row.kind === "web") push(row.label, row.url);
  for (const row of base.sources) push(row.label, row.url);

  const angle = result.angle.trim();
  const audience = result.audience.trim();
  return {
    ...base,
    brief: {
      ...base.brief,
      promise: oneLinePromise(result.promise) || base.brief.promise,
      angle: angle ? oneLinePromise(angle, 180) : base.brief.angle,
      audience: audience || base.brief.audience,
    },
    summary: result.summary,
    keyPoints: result.keyPoints,
    viewerQuestions: result.viewerQuestions,
    usefulMaterial: material,
    ideasAndAngles: result.angles,
    sources: sourceRows,
  };
}

export async function researchEngine(input: {
  base: ResearchPack;
  topic: string;
  notes?: string | null;
  sourceUrl?: string | null;
  contextAttachments: ContextAttachment[];
  libraryNotes: string[];
  tier?: LlmTier;
  /** Who the creator is (see `creatorBrief`). Without it, research is written for a generic channel. */
  creator?: string | null;
}): Promise<ResearchPack> {
  const web = await webResearch(oneLinePromise(input.topic, 300) || input.topic);
  const sources = numberedSources({ web, sourceUrl: input.sourceUrl, contextAttachments: input.contextAttachments });
  const voice = input.contextAttachments.flatMap((file) => file.voice?.claims.map((claim) => claim.text) ?? []).slice(0, 6);
  const result = await llmJson(
    {
      system: SYSTEM,
      user: researchUserPayload({
        topic: input.topic,
        notes: input.notes,
        format: input.base.brief.format,
        length: input.base.brief.length,
        sources,
        webNotes: web?.notes,
        relatedTitles: input.base.relatedVideos.map((card) => card.title).slice(0, 10),
        libraryNotes: input.libraryNotes.slice(0, 8),
        voice,
        creator: input.creator,
      }),
      schemaName: "researchResult",
      task: "research",
      tier: input.tier,
      check: (value) => researchIssues(value, input.topic),
    },
    researchResultSchema,
  );
  if (!result) {
    // No model answer: still show the real pages the search found.
    if (!web?.citations.length) return input.base;
    return {
      ...input.base,
      sources: [...web.citations.map((cite) => ({ label: cite.title, url: cite.url })), ...input.base.sources],
    };
  }
  return mergeResearch(input.base, result, sources);
}

/** Research as the engines read it: Thumbnail, Script and Kit are written from this. */
export function researchDigest(pack: ResearchPack | null | undefined, max = 4000): string {
  if (!pack || typeof pack !== "object") return "";
  const lines: string[] = [];
  const brief = pack.brief ?? ({} as Partial<ResearchPack["brief"]>);
  if (brief.promise) lines.push(`Promise: ${brief.promise}`);
  if (brief.angle) lines.push(`Angle: ${brief.angle}`);
  if (brief.audience) lines.push(`For: ${brief.audience}`);
  if (pack.keyPoints?.length) lines.push(`Key points, in order:\n${pack.keyPoints.map((p, i) => `${i + 1}. ${p}`).join("\n")}`);
  if (pack.summary?.length) lines.push(`Background:\n${pack.summary.join("\n")}`);
  const material = (pack.usefulMaterial ?? []).filter((item) => item?.content && item.source !== "Brief");
  if (material.length) {
    lines.push(`Facts and quotes you may use (stay true to them):\n${material.map((item) => `- [${item.type}] ${item.content} (${item.source})`).join("\n")}`);
  }
  if (pack.viewerQuestions?.length) lines.push(`Viewer questions to answer:\n${pack.viewerQuestions.map((q) => `- ${q}`).join("\n")}`);
  if (pack.relatedVideos?.length) {
    lines.push(`Already made (do not repeat; be different):\n${pack.relatedVideos.slice(0, 6).map((card) => `- ${card.title}`).join("\n")}`);
  }
  const out = lines.join("\n\n");
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}
