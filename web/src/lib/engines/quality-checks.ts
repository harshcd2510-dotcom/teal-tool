import type { KitResult } from "./kit.ts";
import type { ResearchResult } from "./research.ts";
import type { PackageDraft, SectionDraft } from "./types.ts";

/**
 * Quality checks that run on every producer's draft before it is saved. Each returns short,
 * concrete instructions the model can act on in one fix-up call (see `llmJson`). They check what
 * makes a pack good, not just safe, and they are deliberately conservative: a check that fires on a
 * good draft costs a model call and changes nothing, because the fix is kept only if it is better.
 */

const STOP = new Set(
  "a an the and or but if so to of in on at for with from by as is are was were be been it its this that these those you your i me my we our they their he she his her how why what when who which do does did not no yes can will just about into than then there here more most very too also only get got make".split(
    " ",
  ),
);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1 && !STOP.has(word));
}

function overlap(a: string[], b: string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

const squash = (text: string) => tokens(text).join(" ");

export const TITLE_MAX_CHARS = 70;

export function packageIssues(packages: PackageDraft[], topic: string): string[] {
  const issues: string[] = [];
  const idea = squash(topic);
  for (const pkg of packages) {
    const length = [...pkg.title].length;
    if (length > TITLE_MAX_CHARS) {
      issues.push(`title ${pkg.slot} is ${length} characters; keep it under ${TITLE_MAX_CHARS} so it is not cut off on phones`);
    }
    if (idea.length > 0 && squash(pkg.title) === idea) {
      issues.push(`title ${pkg.slot} only repeats the creator's idea; write a title a viewer would choose to click`);
    }
  }
  for (let i = 0; i < packages.length; i += 1) {
    for (let j = i + 1; j < packages.length; j += 1) {
      const a = packages[i]!;
      const b = packages[j]!;
      if (overlap(tokens(a.title), tokens(b.title)) >= 0.8) {
        issues.push(
          `titles ${a.slot} and ${b.slot} say almost the same thing; each should serve its own job (${a.job} vs ${b.job}) with a different angle`,
        );
      }
    }
  }
  return issues;
}

export type ThumbCopy = { slot: "a" | "b" | "c"; textOnThumb: string };

export function thumbnailIssues(thumbs: ThumbCopy[]): string[] {
  const issues: string[] = [];
  const seen = new Map<string, string>();
  for (const thumb of thumbs) {
    const text = thumb.textOnThumb.trim();
    const words = text.split(/\s+/).filter(Boolean);
    if ([...text].length > 25 || words.length > 5) {
      issues.push(`textOnThumb ${thumb.slot} ("${text}") is too long to read on a phone; use 2-4 words under 25 characters`);
    }
    const key = squash(text);
    const earlier = key ? seen.get(key) : undefined;
    if (earlier) issues.push(`textOnThumb ${earlier} and ${thumb.slot} are the same; make each concept different`);
    else if (key) seen.set(key, thumb.slot);
  }
  return issues;
}

/** A title repeats its thumbnail text when this share of the text's words are already in the title. */
export const THUMB_TITLE_OVERLAP = 0.8;

/** Slots whose title mostly repeats the words on its thumbnail. */
export function titlesRepeatingThumbText(
  packages: Array<Pick<PackageDraft, "slot" | "title">>,
  thumbs: ThumbCopy[],
): Array<PackageDraft["slot"]> {
  const textBySlot = new Map(thumbs.map((thumb) => [thumb.slot, thumb.textOnThumb]));
  return packages
    .filter((pkg) => {
      const own = tokens(textBySlot.get(pkg.slot) ?? "");
      return own.length >= 2 && overlap(own, tokens(pkg.title)) >= THUMB_TITLE_OVERLAP;
    })
    .map((pkg) => pkg.slot);
}

/**
 * The title and the thumbnail are read together, so a title that repeats its thumbnail text wastes
 * one of them. One pair may match on purpose; two or more means the pack is repeating itself. The
 * title is what gets rewritten: it is plain text and cheap, while the thumbnail text is what the
 * image is built around.
 */
export function titleRepeatIssues(
  packages: Array<Pick<PackageDraft, "slot" | "title">>,
  thumbs: ThumbCopy[],
): string[] {
  const repeats = titlesRepeatingThumbText(packages, thumbs);
  if (repeats.length < 2) return [];
  const textBySlot = new Map(thumbs.map((thumb) => [thumb.slot, thumb.textOnThumb]));
  return repeats.map(
    (slot) =>
      `title ${slot} repeats its thumbnail text ("${textBySlot.get(slot)}"); rewrite the title so it says what the thumbnail does not (the payoff, the method, the question), keeping its job and angle`,
  );
}

/** The "Key points, in order" list from a Research digest. */
export function digestKeyPoints(digest: string | undefined): string[] {
  if (!digest) return [];
  const match = digest.match(/Key points, in order:\n((?:\d+\. .*(?:\n|$))+)/);
  if (!match) return [];
  return match[1]!
    .split("\n")
    .map((line) => line.replace(/^\d+\.\s*/, "").trim())
    .filter(Boolean);
}

const STAGE_DIRECTION = /\[(?:b-?roll|cut|music|sfx|camera|broll|graphic|on[- ]screen)[^\]]*\]|\((?:cut to|b-?roll|show|camera|zoom)[^)]*\)|\bcut to\b/i;
const THROAT_CLEARING = /^\s*(?:hey|hi|hello|what'?s up)\b[^.!?]{0,30}(?:guys|everyone|everybody|friends|all)\b|^\s*welcome (?:back )?to\b|^\s*in this video\b/i;

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** A key point counts as covered when at least two of its content words (or all, if fewer) are in the script. */
function covered(point: string, hay: Set<string>): boolean {
  const own = [...new Set(tokens(point).filter((word) => word.length >= 4))];
  if (own.length === 0) return true;
  const need = Math.min(2, own.length);
  return own.filter((word) => hay.has(word) || [...hay].some((h) => h.length >= 5 && word.length >= 5 && h.slice(0, 5) === word.slice(0, 5))).length >= need;
}

export function scriptIssues(
  sections: Array<Pick<SectionDraft, "idx" | "fullScript">>,
  input: { targetWordCount?: number | null; research?: string },
): string[] {
  const issues: string[] = [];
  const ordered = sections.slice().sort((a, b) => a.idx - b.idx);
  const total = ordered.reduce((sum, row) => sum + words(row.fullScript), 0);
  const target = input.targetWordCount;
  if (target && target > 0 && (total < target * 0.7 || total > target * 1.35)) {
    issues.push(`the script is ${total} spoken words; the target is about ${target}. Adjust the sections to land near it`);
  }
  for (const row of ordered) {
    if (STAGE_DIRECTION.test(row.fullScript)) {
      issues.push(`section ${row.idx} fullScript has camera, B-roll or edit directions; fullScript is spoken words only (put visuals in visualCue)`);
    }
  }
  const hook = ordered[0];
  if (hook && THROAT_CLEARING.test(hook.fullScript)) {
    issues.push("the hook opens with a greeting or \"in this video\"; open straight on the promise or the most interesting moment");
  }
  const all = ordered.map((row) => row.fullScript).join(" ");
  // Mostly Devanagari scripts are written in another script than the (English) Research: skip coverage.
  const devanagari = (all.match(/[ऀ-ॿ]/g) ?? []).length;
  if (devanagari < all.length * 0.2) {
    const hay = new Set(tokens(all));
    const missing = digestKeyPoints(input.research).filter((point) => !covered(point, hay));
    if (missing.length >= 2) {
      issues.push(`the script skips these Research key points: ${missing.map((point) => `"${point}"`).join("; ")}. Land each one somewhere it fits`);
    }
  }
  return issues;
}

export function researchIssues(result: Pick<ResearchResult, "promise" | "keyPoints" | "summary">, topic: string): string[] {
  const issues: string[] = [];
  const idea = squash(topic);
  if (idea && squash(result.promise) === idea) {
    issues.push("promise repeats the creator's idea back; say what the viewer walks away with");
  }
  if (result.keyPoints.length < 3) issues.push("give 3-6 keyPoints the video must land, in order");
  if (result.summary.length === 0) issues.push("summary is empty; teach the topic in 2-4 short paragraphs");
  return issues;
}

const GENERIC_TAGS = new Set(["youtube", "video", "vlog", "viral", "trending", "subscribe", "new video", "2024", "2025", "2026"]);

export function kitIssues(result: Pick<KitResult, "description" | "tags">, title: string): string[] {
  const issues: string[] = [];
  const firstLine = result.description.split("\n").find((line) => line.trim())?.trim() ?? "";
  if (firstLine && squash(firstLine).startsWith(squash(title)) && squash(title).length > 0) {
    issues.push("the description opens with the title; open with a hook line for the right viewer instead");
  }
  const unique = new Set(result.tags.map((tag) => tag.toLowerCase().replace(/^#/, "").trim()));
  const generic = [...unique].filter((tag) => GENERIC_TAGS.has(tag));
  if (generic.length > 0) issues.push(`drop generic tags (${generic.join(", ")}); use phrases people search for this video`);
  if (unique.size - generic.length < 6) issues.push("give at least 8 distinct search phrases as tags");
  return issues;
}
