import {
  assembleIntelligence,
  filterIntelligenceForTask,
  formatIntelligenceForEngine,
  readChannelFacts,
  type EngineIntelTask,
} from "../intelligence/assemble";
import { identityCardsNote } from "../identity/assemble.ts";
import type { BrainPriors, EngineContext, IdentityInput } from "./types";

export function normalizeTopic(topic: string): string {
  return topic.trim().replace(/\s+/g, " ") || "this topic";
}

export function clipPhrase(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1)).replace(/\s+\S*$/, "")}…`;
}

function compactValue(value: unknown, depth = 0): unknown {
  if (depth > 3) return "[…]";
  if (typeof value === "string") return value.length > 180 ? `${value.slice(0, 177)}…` : value;
  if (typeof value === "number" || typeof value === "boolean" || value == null) return value;
  if (Array.isArray(value)) return value.slice(0, 8).map((item) => compactValue(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(0, 12)) {
      out[key] = compactValue(entry, depth + 1);
    }
    return out;
  }
  return String(value);
}

export function compactBrain(brain: BrainPriors): string {
  return JSON.stringify({
    ready: brain.ready,
    packaging: compactValue(brain.packaging),
    content: compactValue(brain.content),
    structure: compactValue(brain.structure),
    creator: compactValue(brain.creator),
  });
}

export function identityNote(identity: IdentityInput): string {
  const cards = identityCardsNote(identity);
  const off =
    identity.enabled &&
    identity.enabled.global === false &&
    !identity.enabled.creator &&
    !identity.enabled.channel &&
    !identity.enabled.thumb &&
    !identity.enabled.script &&
    !identity.enabled.voice;
  if (off) {
    return cards;
  }
  const count = identity.refs.length;
  const face =
    count >= 3
      ? `Creator Identity has ${count} face refs. Do not invent thumbnail files.`
      : `graphic-only until 3 face refs (currently ${count}). Do not invent thumbnails.`;
  return cards ? `${face}\n${cards}` : face;
}

export function brainReadinessLine(brain: BrainPriors): string {
  return brain.ready
    ? "Channel Brain has priors. Cite them in words only. Never a numeric CTR forecast or +18%."
    : "Channel Brain is thin — structural recommendation only. Do not invent channel-specific stats.";
}

export function kindInstruction(kind: EngineContext["kind"]): string {
  if (kind === "rescue") {
    return "Kind is rescue: these are NEW packages/script for an existing published video, not a next explainer about building a system.";
  }
  if (kind === "partial_tool") {
    return "Kind is a partial from Tools: still a complete Video about THIS topic.";
  }
  return "Kind is next: a new video about THIS topic.";
}

function intelligenceFor(ctx: EngineContext, task?: EngineIntelTask) {
  const bundle = ctx.intelligence
    ? ctx.intelligence
    : assembleIntelligence({
        channelId: ctx.channelMemoryOn !== false && ctx.brain.ready ? "engine" : null,
        memoryOn: ctx.channelMemoryOn !== false && ctx.brain.ready,
        facts:
          ctx.channelMemoryOn !== false && ctx.brain.ready
            ? readChannelFacts("engine", ctx.brain.packaging, ctx.brain.content)
            : null,
        lessons: ctx.lessons,
      });
  return task ? filterIntelligenceForTask(bundle, task) : bundle;
}

/**
 * Who the creator is, for producers that don't take the full engine payload (Research, Kit): their
 * Identity cards, channel facts or public profile and verified lessons, and the language they write
 * in. Empty when nothing is known, so the producer writes for a generic channel rather than a guessed one.
 */
export function creatorBrief(
  ctx: Pick<EngineContext, "identity" | "intelligence" | "voice" | "brain" | "channelMemoryOn" | "lessons" | "topic" | "kind">,
): string {
  const cards = identityCardsNote(ctx.identity);
  const bundle = intelligenceFor(ctx as EngineContext);
  const claims = bundle.claims.length > 0 ? formatIntelligenceForEngine(bundle) : "";
  return [cards, claims, ctx.voice?.copy ?? ""].filter((part) => part.trim().length > 0).join("\n");
}

export function engineUserPayload(ctx: EngineContext, task?: EngineIntelTask): string {
  const topic = normalizeTopic(ctx.topic);
  const selected = ctx.selectedPackage
    ? `Selected package: slot ${ctx.selectedPackage.slot} / ${ctx.selectedPackage.job} / ${ctx.selectedPackage.title}`
    : "No package selected yet.";
  const notes = ctx.notes?.trim() ? `Creator notes: ${ctx.notes.trim()}` : "No extra notes.";
  const source = ctx.sourceUrl?.trim()
    ? `Reference URL: ${ctx.sourceUrl.trim()}`
    : "No reference URL.";
  const faceInBroll = ctx.allowCreatorFaceInBroll
    ? "Creator opted in to face-in-B-roll for generate shots."
    : "Do not generate the creator's face in B-roll. Film shots may be the creator recording themselves.";
  const packagingBound =
    task === "package" || task === "thumbnail"
      ? "This engine writes packaging. Do not mention hold, AVP, retention %, or a content lesson as a reason a title or thumbnail will work. CTR is packaging. Retention is content."
      : "";
  return [
    `Topic: ${topic}`,
    notes,
    source,
    `Kind: ${ctx.kind}`,
    kindInstruction(ctx.kind),
    brainReadinessLine(ctx.brain),
    identityNote(ctx.identity),
    faceInBroll,
    packagingBound,
    lessonsLine(ctx),
    selected,
    ctx.format || ctx.targetLengthKey || ctx.targetWordCount
      ? `Length: format=${ctx.format ?? "auto"} key=${ctx.targetLengthKey ?? "auto"} targetWords=${ctx.targetWordCount ?? "n/a"} durationHint=${ctx.durationHint ?? "n/a"}`
      : "",
    formatIntelligenceForEngine(intelligenceFor(ctx, task)),
    (task === "package" || task === "thumbnail") && ctx.voice?.copy ? ctx.voice.copy : "",
    task === "broll" && ctx.sections?.length ? writtenSectionsLine(ctx.sections) : "",
    ctx.research?.trim()
      ? `RESEARCH for this video (written first; deliver its promise and angle, build on its key points, use only its facts and numbers):\n${ctx.research.trim()}`
      : "",
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

/** The script as written, so shots are planned against what is actually said in each section. */
export function writtenSectionsLine(sections: NonNullable<EngineContext["sections"]>): string {
  const rows = sections
    .slice()
    .sort((a, b) => a.idx - b.idx)
    .map((row) => `- idx ${row.idx} · ${row.title}: ${clipPhrase((row.talkingPoints || row.fullScript || "").replace(/\s+/g, " "), 320)}`);
  return `WRITTEN SCRIPT (plan shots for what is said in each section; sectionIdx must be one of these idx values):\n${rows.join("\n")}`;
}

function lessonsLine(ctx: EngineContext): string {
  if (ctx.intelligence) {
    return "Verified lessons, if eligible, are in the intelligence claims below. A content hold lesson is not a reason a title will work. CTR is packaging. Retention is content.";
  }
  // Memory OFF never sends channel lessons, even if a caller left them on the context.
  if (ctx.channelMemoryOn === false || !ctx.lessons || ctx.lessons.length === 0) {
    return "No verified lessons yet. Silence when n is weak. Do not invent CTR or lift.";
  }
  return `Verified lessons (catalog + Reach facts, not forecasts):\n${ctx.lessons
    .map((item) => `- [${item.kind}/${item.confidence}/n=${item.evidenceN}] ${item.belief}`)
    .join("\n")}`;
}
