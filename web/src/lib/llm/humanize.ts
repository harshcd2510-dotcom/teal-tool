/**
 * Deterministic humanizer: the net under the prompt's writing rules.
 *
 * Models still slip into stock openers, sign-offs and "AI vocabulary". This
 * pass removes the ones that are safe to remove without a model: whole-line
 * sycophantic openers and closers, and single words with a plain swap.
 * It never rewrites meaning, numbers, names, URLs or Markdown structure.
 */

/** Lines that exist only to flatter or sign off. Removed whole. */
const OPENER_LINE =
  /^(?:(?:great|good|excellent|awesome|fantastic) question[!.]?|(?:certainly|absolutely|of course|sure thing|sure)[!,.]?\s*(?:here(?:'|’)s.*)?|i(?:'|’)d be (?:happy|glad) to help.*|what a (?:great|fantastic) (?:question|idea)[!.]?)$/i;

const CLOSER_LINE =
  /^(?:i hope (?:this|that) helps.*|hope (?:this|that) helps.*|let me know if you (?:have|need) any (?:other|more|further) (?:questions|help).*|feel free to (?:ask|reach out).*|happy (?:creating|filming)[!.]?|good luck(?: with your channel)?[!.]?|you(?:'|’)ve got this[!.]?)$/i;

/** Inline openers at the very start of the reply. */
const LEADING_FLUFF =
  /^(?:(?:great|good|excellent) question[!.,]?\s+|(?:certainly|absolutely|of course)[!,.]\s+)/i;

type Swap = [RegExp, string];

/** Word swaps that keep grammar intact. Case of the first letter is preserved. */
const SWAPS: Swap[] = [
  [/\bdelve(?:s)? (?:deep )?into\b/gi, "dig into"],
  [/\bdelving (?:deep )?into\b/gi, "digging into"],
  [/\butiliz(e|es|ed|ing)\b/gi, "us$1"],
  [/\bleverag(e|es|ed|ing)\b/gi, "us$1"],
  [/\bin today(?:'|’)s (?:fast-paced |digital |competitive )*(?:world|landscape|era)\b,?\s*/gi, ""],
  [/\bit(?:'|’)s (?:important|worth) (?:to note|noting) that\s+/gi, ""],
  [/\bat the end of the day,?\s*/gi, ""],
  [/\bin order to\b/gi, "to"],
  [/\bseamless(ly)?\b/gi, "smooth$1"],
  [/\bgame[- ]changer\b/gi, "big win"],
  [/\bsupercharg(e|es|ed|ing)\b/gi, "boost$1"],
  [/\ba testament to\b/gi, "proof of"],
  [/\bplethora of\b/gi, "lot of"],
  [/\bmyriad of\b/gi, "lot of"],
  [/\b(?:moreover|furthermore|additionally),\s*/gi, ""],
  [/\bin conclusion,\s*/gi, ""],
];

function keepCase(original: string, replacement: string): string {
  if (!replacement) return replacement;
  const first = original.charAt(0);
  return first === first.toUpperCase() && first !== first.toLowerCase()
    ? replacement.charAt(0).toUpperCase() + replacement.slice(1)
    : replacement;
}

function swapLine(line: string): string {
  let out = line;
  for (const [re, replacement] of SWAPS) {
    out = out.replace(re, (match, ...groups) => {
      const expanded = replacement.replace(/\$(\d)/g, (_, n: string) => String(groups[Number(n) - 1] ?? ""));
      return keepCase(match, expanded);
    });
  }
  if (out === line) return line;
  // A removed lead-in can leave a lowercase sentence start.
  return out.replace(/(^|[.!?]\s+|^\s*(?:[-*]|\d+[.)])\s+)([a-z])/g, (_, lead: string, ch: string) => lead + ch.toUpperCase());
}

function isUrlish(line: string): boolean {
  return /^\s*(?:https?:\/\/|\[[^\]]*\]\(https?:)/.test(line);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A creator's own phrases ("at the end of the day" can be a catchphrase) survive the swaps:
 * each one is parked behind a placeholder while the line is rewritten.
 */
function swapLineKeeping(line: string, keep: readonly string[]): string {
  if (keep.length === 0) return swapLine(line);
  const parked: string[] = [];
  let guarded = line;
  for (const phrase of keep) {
    const trimmed = phrase.trim();
    if (!trimmed) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(trimmed).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu");
    guarded = guarded.replace(re, (match) => {
      parked.push(match);
      return `\u0000${parked.length - 1}\u0000`;
    });
  }
  if (parked.length === 0) return swapLine(line);
  return swapLine(guarded).replace(/\u0000(\d+)\u0000/g, (_, n: string) => parked[Number(n)] ?? "");
}

function mentionsKept(line: string, keep: readonly string[]): boolean {
  const lower = line.toLowerCase();
  return keep.some((phrase) => phrase.trim() && lower.includes(phrase.trim().toLowerCase()));
}

/** Humanize one Markdown or plain-text string. `keep` lists phrases to leave exactly as written. */
export function humanizeText(text: string, keep: readonly string[] = []): string {
  if (!text.trim()) return text;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const [index, raw] of lines.entries()) {
    const bare = raw.trim().replace(/^[#>*_\s]+|[*_\s]+$/g, "");
    const kept = mentionsKept(bare, keep);
    if (!kept && OPENER_LINE.test(bare) && out.every((line) => !line.trim())) continue;
    if (!kept && CLOSER_LINE.test(bare) && lines.slice(index + 1).every((line) => !line.trim())) continue;
    if (isUrlish(raw) || /^\s*\|/.test(raw) && /https?:/.test(raw)) {
      out.push(raw);
      continue;
    }
    out.push(swapLineKeeping(raw, keep));
  }
  const joined = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (mentionsKept(joined.slice(0, 40), keep)) return joined;
  const trimmed = joined.replace(LEADING_FLUFF, "");
  if (trimmed === joined) return joined;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/** Keys whose values are identifiers or links, never prose. */
const SKIP_KEYS = new Set(["url", "href", "id", "idx", "slot", "kind", "type", "claimIds", "source", "sources", "tags"]);

/** Humanizes every prose string inside a parsed JSON response. */
export function humanizeJson<T>(value: T, key?: string, keep: readonly string[] = []): T {
  if (key && SKIP_KEYS.has(key)) return value;
  if (typeof value === "string") {
    return (value.length > 12 ? humanizeText(value, keep) : value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => humanizeJson(item, key, keep)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = humanizeJson(v, k, keep);
    }
    return out as T;
  }
  return value;
}

/** Phrases that still read as AI after the swap pass. Used by tests and the eval script. */
export const AI_TELLS =
  /\b(?:delve|tapestry|great question|i hope this helps|in today's fast-paced|it's worth noting|leverage|utilize|game-changer|seamless)\b/i;

export function aiTellCount(text: string): number {
  return (text.match(new RegExp(AI_TELLS.source, "gi")) ?? []).length;
}
