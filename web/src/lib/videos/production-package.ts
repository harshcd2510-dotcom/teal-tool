/** Locked production package shapes (product SoT Aug 2026). */

export type VideoContract = {
  promise: string;
  audience: string;
  angle: string;
  format: "long" | "short" | "auto";
  durationHint: string;
  targetWordCount: number | null;
  channelMemoryOn: boolean;
};

export type RelatedVideoCard = {
  title: string;
  viewsLabel?: string;
  covers: string;
  /** Empty when unsupported — silence is valid. */
  opportunity: string;
  url?: string;
  thumbUrl?: string;
};

export type UsefulMaterialItem = {
  type: "Fact" | "Quote" | "Stat" | "Story" | "Counterpoint";
  content: string;
  source: string;
  /** A real link (web search result, pasted URL). Never model-invented. */
  url?: string;
};

export type ResearchPack = {
  brief: {
    what: string;
    audience: string;
    promise: string;
    angle: string;
    format: string;
    length: string;
  };
  /** Short "what you need to know" paragraphs. Empty when nothing useful was found. */
  summary?: string[];
  /** The points this video has to land; Script and Thumbnail build on them. */
  keyPoints?: string[];
  /** Questions viewers actually ask; omitted when not useful. */
  viewerQuestions?: string[];
  relatedVideos: RelatedVideoCard[];
  usefulMaterial: UsefulMaterialItem[];
  ideasAndAngles: string[];
  sources: Array<{ label: string; url?: string }>;
  risks?: string[];
  /** Built from a Research tool run ("Produce the full Video"): Produce keeps it instead of researching again. */
  origin?: ResearchOrigin;
};

export type ResearchOrigin = { tool: "research"; sessionId: string; runId: string };

export type EditPlanRow = {
  timeLabel: string;
  beat: string;
  speakRef: string;
  onScreen: string;
  capture: string;
  resources: string;
  /** Engine-derived camera / asset direction. Never a client-side modulo fake. */
  motionCue: string;
};

export type EditPlan = {
  rows: EditPlanRow[];
};

export type KitPack = {
  title: string;
  description: string;
  chapters: string;
  tags: string[];
  checklist: string[];
  sources: string | null;
};

/** Creator Context attachments (files). Text excerpts feed Research; binaries are stored when R2 is on. */
export type ContextAttachment = {
  kind: "text" | "transcript" | "pdf" | "image" | "other";
  filename: string;
  contentType: string;
  sizeBytes: number;
  r2Key: string | null;
  textExcerpt: string | null;
  /** True when extract hit the excerpt cap (not the whole document). */
  excerptPartial?: boolean;
  /** True when text was kept and/or bytes were uploaded. */
  stored: boolean;
  /** Bounded voice evidence from owned .srt/.vtt. Never a YouTube scrape. */
  voice?: {
    format: "srt" | "vtt";
    cueCount: number;
    durationMs: number;
    claims: Array<{ key: string; text: string; evidence: string[] }>;
  };
};

export const LENGTH_PRESETS = [
  { key: "auto", label: "Auto", words: null as number | null, format: "auto" as const },
  { key: "s100", label: "100 words (~1 min)", words: 100, format: "short" as const },
  { key: "s150", label: "150 words (~1.5 min)", words: 150, format: "short" as const },
  { key: "s200", label: "200 words (~1.8 min)", words: 200, format: "short" as const },
  { key: "s250", label: "250 words (~2 min)", words: 250, format: "short" as const },
  { key: "s300", label: "300 words (~2.5 min)", words: 300, format: "short" as const },
  { key: "l500", label: "500 words (~3.3 min)", words: 500, format: "long" as const },
  { key: "l750", label: "750 words (~5 min)", words: 750, format: "long" as const },
  { key: "l1000", label: "1000 words (~6.7 min)", words: 1000, format: "long" as const },
  { key: "l1250", label: "1250 words (~8.3 min)", words: 1250, format: "long" as const },
  { key: "l1500", label: "1500 words (~10 min)", words: 1500, format: "long" as const },
  { key: "l2000", label: "2000 words (~13 min)", words: 2000, format: "long" as const },
  { key: "l3000", label: "3000 words (~20 min)", words: 3000, format: "long" as const },
] as const;

export type LengthPresetKey = (typeof LENGTH_PRESETS)[number]["key"];

export function parseLengthKey(value: unknown): LengthPresetKey {
  const key = String(value ?? "auto");
  return LENGTH_PRESETS.some((item) => item.key === key) ? (key as LengthPresetKey) : "auto";
}

export function lengthPreset(key: LengthPresetKey) {
  return LENGTH_PRESETS.find((item) => item.key === key) ?? LENGTH_PRESETS[0];
}

export function parseMemoryOn(value: unknown): boolean {
  if (value === false || value === "false" || value === "off" || value === "0") return false;
  return true;
}
