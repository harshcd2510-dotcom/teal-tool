import type { BestSize } from "@/lib/llm/route-table";
import type { LlmTask } from "@/lib/llm/types";

export const TOOL_SLUGS = [
  "ideas",
  "research",
  "packaging",
  "script",
  "broll",
  "metadata",
] as const;

export type ToolSlug = (typeof TOOL_SLUGS)[number];
export type ToolEngine = "package" | "research" | "script" | "broll" | "kit";
export type SourceTool = "thumbs" | "script" | "broll";

/**
 * Best mode on a tool: a `BEST_PRICES` size for the writing, or "image" for the
 * best thumbnail image (the Thumbnail tab's Best · 4); null = none (B-roll's shot specs are not a Best task).
 */
export type ToolBest = Exclude<BestSize, "produce" | "produceVoice"> | "image" | null;

export type ToolDef = {
  slug: ToolSlug;
  title: string;
  subtitle: string;
  engine: ToolEngine;
  sourceTool: SourceTool;
  runHint: string;
  best: ToolBest;
  /** The model tasks Best upgrades on this tool; unset = every Best task the run makes. */
  bestTasks?: readonly LlmTask[];
};

export const TOOLS: Record<ToolSlug, ToolDef> = {
  ideas: {
    slug: "ideas",
    title: "Ideas",
    subtitle: "Three directions for your next video",
    engine: "package",
    sourceTool: "thumbs",
    runHint:
      "Three directions from the same packaging engine as a complete Video.",
    // Best · 2: one title set.
    best: "small",
  },
  research: {
    slug: "research",
    title: "Research",
    subtitle: "Learn a topic inside out before you film",
    engine: "research",
    // No research value in the source_tool enum; a Video started from Research is a scripted Video.
    sourceTool: "script",
    runHint:
      "Sourced research on a topic: what to know, facts, stories, debates, and what is already on YouTube.",
    // Best · 10: both reports (the topic, the YouTube lens) on a Best model. The three web searches stay on
    // the usage pool either way.
    best: "research",
  },
  packaging: {
    slug: "packaging",
    title: "Thumbnails",
    subtitle: "One thumbnail, made for your idea",
    engine: "package",
    sourceTool: "thumbs",
    runHint: "One thumbnail image. Never a CTR forecast.",
    best: "image",
  },
  script: {
    slug: "script",
    title: "Script",
    subtitle: "A hook and a story you can read aloud",
    engine: "script",
    sourceTool: "script",
    runHint:
      "Hook plus sections from the same script engine as a complete Video.",
    // Best · 5: one script (one main piece).
    best: "main",
  },
  broll: {
    slug: "broll",
    title: "B-roll",
    subtitle: "The shots that carry your story",
    engine: "broll",
    sourceTool: "broll",
    runHint:
      "Shot specs from this idea. On a full Video, B-roll can also follow Script/Edit.",
    best: null,
  },
  metadata: {
    slug: "metadata",
    title: "Metadata",
    subtitle: "Description, chapters and tags, ready for Studio",
    engine: "kit",
    sourceTool: "thumbs",
    runHint: "Title, description, chapters, tags, checklist. Not an SEO score.",
    // Best · 3: the titles and the description a Best model writes. The script draft it reads for chapters
    // stays on Auto, so Best doesn't pay for a whole script here.
    best: "metadata",
    bestTasks: ["package", "kit"],
  },
};

const LEGACY_TOOL_REDIRECT: Record<string, ToolSlug> = {
  titles: "packaging",
  thumbnails: "packaging",
  hooks: "script",
};

export function isToolSlug(value: string): value is ToolSlug {
  return (TOOL_SLUGS as readonly string[]).includes(value);
}

export function legacyToolRedirect(slug: string): ToolSlug | null {
  return LEGACY_TOOL_REDIRECT[slug] ?? null;
}
