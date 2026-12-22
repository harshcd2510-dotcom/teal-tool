import { stripForecastLanguage } from "../engines/sanitize.ts";
import type { EditPlan, KitPack, ResearchPack, UsefulMaterialItem } from "./production-package.ts";

const FILLER = /\b(really|just|actually|basically|literally|very)\b/gi;
const CLICKBAIT = [
  /\byou won'?t believe\b/gi,
  /\bgone (wrong|viral)\b/gi,
  /\bsecret to\b/gi,
  /\binsane\b/gi,
  /\bshocking\b/gi,
  /\bthis one trick\b/gi,
  /[!?]{2,}/g,
];

function collapse(text: string): string {
  return text.replace(/\s{2,}/g, " ").replace(/\s+([,.;:!?])/g, "$1").trim();
}

export function quietTitle(title: string, topic: string): string {
  let next = title.trim();
  for (const pattern of CLICKBAIT) next = next.replace(pattern, "");
  next = next.replace(/[!?]+$/g, "").replace(/[|–—].*$/, (chunk) => (chunk.length > 24 ? "" : chunk));
  next = collapse(next).replace(/^the /i, "");
  if (next.length > 70) next = `${next.slice(0, 69).replace(/\s+\S*$/, "")}`;
  if (!next || next.toLowerCase() === title.trim().toLowerCase()) {
    const clipped = topic.trim().slice(0, 70);
    next = clipped && clipped.toLowerCase() !== title.trim().toLowerCase() ? clipped : title.replace(/[::].*$/, "").trim();
  }
  if (!next || next === title.trim()) {
    next = title.replace(/\s+that (?:will|you'll).*$/i, "").trim() || topic.trim();
  }
  return next || title;
}

export function tightenProse(text: string): string {
  const cleaned = collapse(text.replace(FILLER, " "));
  const sentences = cleaned.split(/(?<=[.!?])\s+/).map((item) => item.trim()).filter(Boolean);
  let next = sentences.slice(0, Math.max(2, Math.ceil(sentences.length * 0.75))).join(" ");
  if (!next) next = cleaned;
  if (next === text.trim()) {
    const words = text.trim().split(/\s+/);
    if (words.length > 12) {
      next = words.slice(0, Math.max(8, Math.floor(words.length * 0.8))).join(" ");
      if (!/[.!?]$/.test(next)) next += ".";
    } else {
      next = `Keep this tight: ${cleaned}`;
    }
  }
  return next;
}

export function rewriteHookLocal(fullScript: string, topic: string): string {
  const tightened = tightenProse(fullScript);
  const lead = `Here's ${topic.trim()} without the wind-up.`;
  const body = tightened.replace(new RegExp(`^here's ${topic.trim()} without the wind-up\\.\\s*`, "i"), "");
  const merged = collapse(`${lead} ${body}`);
  const words = merged.split(/\s+/);
  if (words.length <= 80) return merged;
  return `${words.slice(0, 80).join(" ")}.`;
}

export type PackRewrite = {
  title: string;
  sections: Array<{ idx: number; talkingPoints: string; fullScript: string }>;
  thumbnails: Array<{ slot: "a" | "b" | "c"; spec: Record<string, unknown> }>;
  clips: Array<{ id: string; title: string; prompt: string; spec: Record<string, unknown> }>;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function onceSuffix(text: string, suffix: string) {
  const escaped = suffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = text.replace(new RegExp(`(?:\\s*${escaped})+$`, "i"), "").trim();
  return `${tightenProse(stripped)} ${suffix}`.replace(/\s+/g, " ").trim();
}

function rewriteThumbSpec(
  spec: unknown,
  title: string,
  technical: boolean,
): Record<string, unknown> {
  const row = asRecord(spec) ?? {};
  const promiseRaw = typeof row.promise === "string" ? row.promise : title;
  const composition =
    typeof row.composition === "string" ? row.composition : "16:9 graphic. Spec only; no generated file.";
  const textRaw = typeof row.textOnThumb === "string" ? row.textOnThumb : title.slice(0, 32);
  const genRaw =
    typeof row.genInstructions === "string"
      ? row.genInstructions
      : `Render 16:9 for “${title}”. Spec only until image generation is enabled.`;
  const promise = stripForecastLanguage(
    technical ? onceSuffix(promiseRaw, "Name the mechanism.") : tightenProse(promiseRaw),
  );
  const genInstructions = technical
    ? onceSuffix(genRaw, "Diagram the mechanism. Do not generate a file.")
    : tightenProse(genRaw);
  return {
    ...row,
    promise,
    composition,
    textOnThumb: textRaw.slice(0, 48),
    genInstructions,
    renderStatus: "deferred",
  };
}

function rewriteClip(
  moment: { id: string; title: string; prompt: string; clipSpecJson: unknown },
  technical: boolean,
) {
  const title = technical ? onceSuffix(moment.title, "Mechanism").slice(0, 80) : tightenProse(moment.title);
  const prompt = technical
    ? onceSuffix(moment.prompt, "Show the mechanism, not the vibe. No creator face unless they opted in.")
    : tightenProse(moment.prompt);
  const row = asRecord(moment.clipSpecJson) ?? {};
  return {
    id: moment.id,
    title: title.slice(0, 80),
    prompt: prompt.slice(0, 600),
    spec: {
      ...row,
      title: title.slice(0, 80),
      prompt: prompt.slice(0, 600),
      renderStatus: "deferred",
    },
  };
}

export function localPackRewrite(input: {
  prompt: string;
  topic: string;
  title: string;
  sections: Array<{ idx: number; talkingPoints: string; fullScript: string; locked: boolean }>;
  packages: Array<{ slot: "a" | "b" | "c"; title: string; thumbSpecJson: unknown }>;
  moments: Array<{ id: string; title: string; prompt: string; clipSpecJson: unknown }>;
}): PackRewrite {
  const technical = /\btechnical\b/i.test(input.prompt);
  const title = quietTitle(input.title, input.topic);
  const sections = input.sections.map((section) => {
    if (section.locked) {
      return { idx: section.idx, talkingPoints: section.talkingPoints, fullScript: section.fullScript };
    }
    const talkingPoints = technical
      ? onceSuffix(section.talkingPoints, "Name the mechanism, not the vibe.")
      : tightenProse(section.talkingPoints);
    const fullScript =
      section.idx === 0
        ? rewriteHookLocal(section.fullScript, input.topic)
        : tightenProse(section.fullScript);
    return { idx: section.idx, talkingPoints, fullScript };
  });
  const chosenSlot = input.packages.find((item) => item.title === input.title)?.slot;
  const thumbnails = input.packages.map((item) => ({
    slot: item.slot,
    spec: rewriteThumbSpec(
      item.thumbSpecJson,
      item.slot === chosenSlot ? title : item.title,
      technical,
    ),
  }));
  const clips = input.moments.map((moment) => rewriteClip(moment, technical));
  return { title, sections, thumbnails, clips };
}

function materialTypeFromPrompt(prompt: string): UsefulMaterialItem["type"] {
  const lower = prompt.toLowerCase();
  if (/\bcounterpoint\b/.test(lower)) return "Counterpoint";
  if (/\bquote\b/.test(lower)) return "Quote";
  if (/\bstat\b|\bpercent\b|\b%/.test(lower)) return "Stat";
  if (/\bstory\b/.test(lower)) return "Story";
  return "Fact";
}

export function emptyResearchPack(topic: string): ResearchPack {
  return {
    brief: {
      what: topic,
      audience: "",
      promise: topic,
      angle: "",
      format: "",
      length: "",
    },
    relatedVideos: [],
    usefulMaterial: [],
    ideasAndAngles: [],
    sources: [],
  };
}

export function localResearchRewrite(pack: ResearchPack, prompt: string): ResearchPack {
  const content = collapse(prompt.replace(/^(add|find|include)\s+/i, "")).slice(0, 800);
  if (content.length < 8) return pack;
  const item: UsefulMaterialItem = {
    type: materialTypeFromPrompt(prompt),
    content,
    source: "Request — verify before filming",
  };
  return {
    ...pack,
    usefulMaterial: [...pack.usefulMaterial, item],
  };
}

export function looksSpoken(text: string): boolean {
  return /["“].{40,}["”]/.test(text) || text.split(/\s+/).length > 40;
}

export function localEditRewrite(plan: EditPlan, prompt: string): EditPlan {
  const lower = prompt.toLowerCase();
  if (/\b(easier to shoot|alone|solo|one camera|no crew)\b/.test(lower) && plan.rows.length > 0) {
    return {
      rows: plan.rows.map((row) => ({
        ...row,
        capture: /\bsolo\b/i.test(row.capture)
          ? row.capture
          : `${row.capture} · solo-friendly (one camera, no crew)`.slice(0, 400),
      })),
    };
  }
  if (/\b(motion|zoom|punch-?in|kinetic)\b/.test(lower) && plan.rows.length > 0) {
    return {
      rows: plan.rows.map((row, idx) => ({
        ...row,
        motionCue:
          idx === 0
            ? "1.15× punch-in on the promise, then hold"
            : "Slow push on the decision, no whip-pan",
      })),
    };
  }
  const cue = collapse(prompt.replace(/^(add|make|include)\s+/i, "")).slice(0, 240);
  if (!cue) return plan;
  const time = prompt.match(/(\d{1,2}:\d{2})/);
  const rows = plan.rows.slice();
  if (rows.length === 0) {
    return {
      rows: [
        {
          timeLabel: time?.[1] ? `${time[1]}–${time[1]}` : "00:00–00:15",
          beat: "Capture",
          speakRef: "→ Script",
          onScreen: "A-roll",
          capture: looksSpoken(cue) ? "A-roll" : cue,
          resources: "",
          motionCue: "Static A-roll hold",
        },
      ],
    };
  }
  const found = time ? rows.findIndex((row) => row.timeLabel.includes(time[1]!)) : -1;
  const idx = found >= 0 ? found : rows.length - 1;
  const target = rows[idx]!;
  const capture = looksSpoken(cue) ? target.capture : `${target.capture} · ${cue}`.replace(/^[ ·]+/, "").slice(0, 400);
  rows[idx] = {
    ...target,
    capture: capture || cue,
  };
  return { rows };
}

export function emptyKitPack(title: string): KitPack {
  return {
    title,
    description: title,
    chapters: "",
    tags: [],
    checklist: [],
    sources: null,
  };
}

export function localKitRewrite(kit: KitPack, prompt: string): KitPack {
  const lower = prompt.toLowerCase();
  const words = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !["add", "seo", "tags", "for", "the", "and", "kit"].includes(word))
    .slice(0, 8);
  if (/\btags?\b/.test(lower) && words.length > 0) {
    const tags = Array.from(new Set([...kit.tags, ...words])).slice(0, 16);
    return { ...kit, tags };
  }
  if (/\bdescription\b/.test(lower)) {
    return { ...kit, description: `${kit.description}\n\n${collapse(prompt)}`.trim().slice(0, 8000) };
  }
  if (/\bchecklist\b/.test(lower)) {
    return { ...kit, checklist: [...kit.checklist, collapse(prompt).slice(0, 80)].slice(0, 16) };
  }
  if (words.length > 0) {
    return { ...kit, tags: Array.from(new Set([...kit.tags, ...words])).slice(0, 16) };
  }
  return kit;
}

