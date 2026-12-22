import type {
  ContextAttachment,
  EditPlan,
  KitPack,
  ResearchPack,
  VideoContract,
} from "./production-package.ts";
import { formatClock } from "./format.ts";
import {
  chaptersFromSections,
  publishDescription,
  publishSources,
  type PublishSection,
} from "./publish.ts";

export function buildVideoContract(input: {
  topic: string;
  notes?: string | null;
  format: "long" | "short" | "auto";
  durationHint: string;
  targetWordCount: number | null;
  channelMemoryOn: boolean;
}): VideoContract {
  const angle =
    input.notes?.trim().split("\n").find((line) => line.trim().length > 0)?.trim() ??
    "Deliver the promise clearly";
  return {
    promise: input.topic.trim(),
    audience: "Viewers who care about this topic",
    angle,
    format: input.format,
    durationHint: input.durationHint,
    targetWordCount: input.targetWordCount,
    channelMemoryOn: input.channelMemoryOn,
  };
}

const DEFAULT_AUDIENCE = "Viewers who care about this topic";
const DEFAULT_ANGLE = "Deliver the promise clearly";
export const PROMISE_MAX = 100;

/** The promise as one line: first sentence or line of the idea, cut at a word near PROMISE_MAX. */
export function oneLinePromise(text: string, max = PROMISE_MAX): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  const firstLine = text.split("\n").map((line) => line.trim()).find(Boolean) ?? flat;
  const sentence = firstLine.match(/^(.{12,}?[.!?])(\s|$)/)?.[1] ?? firstLine;
  const line = sentence.trim();
  if (line.length <= max) return line;
  return `${line.slice(0, max - 1).replace(/\s+\S*$/, "").replace(/[,;:—–-]\s*$/, "")}…`;
}

/**
 * The Research stage before (or without) the model: the brief, Related videos (your channel and
 * Library) and real links only. No echo of the creator's own notes, no placeholder lines — the
 * Research engine adds the actual findings.
 */
export function buildResearchPack(input: {
  topic: string;
  notes?: string | null;
  sourceUrl?: string | null;
  contract: VideoContract;
  chosenTitle?: string | null;
  relatedVideos?: ResearchPack["relatedVideos"];
  contextAttachments?: ContextAttachment[];
  libraryAttachments?: Array<{
    title: string;
    kind: string;
    notes?: string | null;
    url?: string | null;
  }>;
}): ResearchPack {
  const related = input.relatedVideos ?? [];
  const sources: ResearchPack["sources"] = [];
  const seen = new Set<string>(related.map((card) => card.url).filter((url): url is string => Boolean(url)));
  const addSource = (label: string, url?: string | null) => {
    const clean = url?.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    sources.push({ label, url: clean });
  };
  addSource("Your link", input.sourceUrl);
  for (const item of input.libraryAttachments ?? []) addSource(`Library · ${item.title}`, item.url);

  const angle = input.contract.angle.trim();
  const audience = input.contract.audience.trim();
  return {
    brief: {
      what: oneLinePromise(input.topic),
      audience: audience === DEFAULT_AUDIENCE ? "" : audience,
      promise: oneLinePromise(input.chosenTitle?.trim() || input.contract.promise),
      angle: angle === DEFAULT_ANGLE ? "" : oneLinePromise(angle, 160),
      format: input.contract.format,
      length: input.contract.durationHint,
    },
    relatedVideos: related,
    usefulMaterial: [],
    ideasAndAngles: [],
    sources,
  };
}

export function buildEditPlan(input: {
  sections: Array<{
    idx: number;
    title: string;
    startLabel: string;
    estS: number;
    visualCue: string;
  }>;
  moments: Array<{
    sectionIdx: number;
    title: string;
    kind: string;
    prompt: string;
  }>;
}): EditPlan {
  let cursor = 0;
  const rows = input.sections.map((section) => {
    const start = cursor;
    cursor += section.estS;
    const end = cursor;
    const related = input.moments.filter((moment) => moment.sectionIdx === section.idx);
    const capture = related
      .map((moment) => `${moment.kind}: ${moment.title} — ${moment.prompt}`)
      .join(" · ");
    return {
      timeLabel: `${formatClock(start)}–${formatClock(end)}`,
      beat: section.title,
      speakRef: `→ Script · ${section.title}`,
      onScreen: section.visualCue,
      capture: capture || "A-roll",
      resources: "",
      motionCue: motionCueFor(section, related.length > 0),
    };
  });
  return { rows };
}

export function motionCueFor(
  section: { idx: number; title: string; visualCue: string },
  hasCapture: boolean,
): string {
  const hay = `${section.title} ${section.visualCue}`.toLowerCase();
  if (section.idx === 0 || /\bhook\b|\bopen\b|\bpromise\b|\bresult first\b/.test(hay)) {
    return "Hold on the promise, then a 1.1× punch-in as the result lands";
  }
  if (/\bcode\b|\bscreen\b|\bdiagram\b|\bwalkthrough\b|\bterminal\b/.test(hay)) {
    return "Static medium on the walkthrough, slow punch-in on the decision";
  }
  if (/\bclose\b|\baction\b|\bcta\b|\bwrap\b/.test(hay)) {
    return "Settle on a static close — no extra camera move";
  }
  if (hasCapture || /\bb-?roll\b|\bcutaway\b|\binsert\b/.test(hay)) {
    return "Cutaway to the capture beat, then snap back to A-roll";
  }
  if (/\bcontrast\b|\bbreaks?\b|\bmiss\b|\bfail/.test(hay)) {
    return "Hard cut on the miss, then a short push into the working version";
  }
  return `Follow the on-screen cue: ${section.visualCue.slice(0, 80)}`;
}

/** Kit Deck copy title: chosen package wins over a stale kitJson title. */
export function kitDeckTitle(input: {
  chosenTitle?: string | null;
  kitTitle?: string | null;
  topic: string;
}): string {
  return input.chosenTitle?.trim() || input.kitTitle?.trim() || input.topic;
}

/** Kit Deck copy fields: chosen package title, and description first line if it was the old kit title. */
export function kitDeckCopy(input: {
  chosenTitle?: string | null;
  kit: KitPack | null;
  topic: string;
}): { title: string; description: string | null } {
  const kit = input.kit
    ? applyChosenTitleToKit(input.kit, input.chosenTitle?.trim() || input.kit.title)
    : null;
  return {
    title: kitDeckTitle({
      chosenTitle: input.chosenTitle,
      kitTitle: kit?.title,
      topic: input.topic,
    }),
    description: kit?.description ?? null,
  };
}

/** Keep description in sync when the first line is the previous title. */
export function applyChosenTitleToKit(kit: KitPack, nextTitle: string): KitPack {
  const next = nextTitle.trim() || kit.title;
  if (next === kit.title) return kit;
  const prev = kit.title.trim();
  const description =
    prev && kit.description.startsWith(prev) ? next + kit.description.slice(prev.length) : kit.description;
  return { ...kit, title: next, description };
}

export function buildKitPack(input: {
  title: string;
  topic: string;
  sections: PublishSection[];
  sourceUrl?: string | null;
  includePublishSources: boolean;
  /** The Research promise, for the template description's first line. */
  summary?: string | null;
  /** Real links Research cited, credited under Sources. */
  sourceUrls?: readonly string[];
}): KitPack {
  const extraUrls = [...new Set([input.sourceUrl?.trim(), ...(input.sourceUrls ?? [])].filter((url): url is string => Boolean(url)))];
  const description = publishDescription({
    title: input.title,
    topic: input.topic,
    sections: input.sections,
    summary: input.summary,
    extraUrls,
    includePublishSources: input.includePublishSources,
    extraSeoTags: true,
  });
  const tags = kitTagsFromTopic(input.topic, input.title);
  return {
    title: input.title,
    description,
    chapters: chaptersFromSections(input.sections),
    tags,
    checklist: [
      "Paste title",
      "Upload thumbnail",
      "Paste description + chapters",
      "Add tags in Studio (list below)",
      "Set audience / made for kids",
      "Visibility",
    ],
    sources: input.includePublishSources
      ? publishSources({ topic: input.topic, extraUrls })
      : null,
  };
}

/** Lightweight tags for Studio — misspellings/synonyms style, not an SEO score. */
const TAG_STOPWORDS = new Set(
  "the and for not but you your this that with from how why what who are was its here there into about just get gets got want wants share something interesting really very more most make makes made will can our their they them his her than then when have has had one all any out new video videos".split(" "),
);

export function kitTagsFromTopic(topic: string, title: string) {
  const words = `${title} ${topic}`
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !TAG_STOPWORDS.has(word));
  const phrase = words.slice(0, 3).join(" ");
  const uniq = Array.from(new Set([...(words.length > 1 ? [phrase] : []), ...words]));
  return uniq.slice(0, 8);
}
