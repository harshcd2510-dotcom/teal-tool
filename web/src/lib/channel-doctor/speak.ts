import type { IntelligenceBundle, IntelligenceClaim } from "../intelligence/types.ts";

/**
 * Creator-facing voice for Channel Doctor's no-LLM path.
 *
 * Intelligence claims are written for engines: they carry guardrails like
 * "Not a forecast. Do not rank Shorts and long-form on one ladder." Those
 * rules keep the models honest, but a creator should never read them. This
 * module turns claims into short, friendly Markdown lines.
 */

/** Engine guardrail sentences. Stripped before anything reaches the thread. */
const GUARDRAIL_SENTENCE =
  /^(do not|don['’]t|not a (forecast|predicted lift)|never a|correlation only|ctr is packaging|retention is content|catalog counts are facts|it does not|they are not a)/i;

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z“"(])/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Drops guardrail sentences and "— do not …" tails from any claim text. */
export function stripGuardrails(text: string): string {
  return sentences(text)
    .map((sentence) => sentence.replace(/\s+[—–-]\s+(do not|don['’]t|not)\b[^.]*\.?$/i, ".").trim())
    .filter((sentence) => !GUARDRAIL_SENTENCE.test(sentence))
    .join(" ")
    .trim();
}

function num(text: string, re: RegExp): string | null {
  return text.match(re)?.[1] ?? null;
}

function formatLabel(label: string): string {
  return label === "long-form" ? "long-form videos" : label === "Shorts" ? "Shorts" : "your videos";
}

/** One friendly line for a channel claim, or null if it has nothing to say. */
export function speakClaim(claim: IntelligenceClaim): string | null {
  const text = claim.text;
  if (claim.id === "channel:catalog-n") {
    const n = num(text, /has (\d+) video/);
    const shorts = num(text, /short:(\d+)/);
    const regular = num(text, /regular:(\d+)/);
    if (!n) return null;
    const split = shorts && regular
      ? ` — ${shorts} Shorts and ${regular} long-form`
      : shorts
        ? " — all Shorts"
        : regular
          ? " — all long-form"
          : "";
    return `**${n} videos** in the catalog so far${split}.`;
  }
  if (claim.id === "channel:format-split") return null;
  if (claim.id.startsWith("channel:ctr-median") && claim.kind !== "unknown") {
    const label = num(text, /Reach on ([^:]+):/) ?? "your videos";
    const browse = num(text, /browse CTR ([\d.]+%)/);
    const search = num(text, /search CTR ([\d.]+%)/);
    const impressions = num(text, /impressions=(\d+)/);
    const where = [
      browse ? `**${browse}** of the time on Browse` : null,
      search ? `**${search}** in Search` : null,
    ].filter(Boolean).join(" and ");
    if (!where) return null;
    const reach = impressions ? ` (across ${Number(impressions).toLocaleString("en-US")} impressions)` : "";
    return `People click your ${formatLabel(label)} ${where}${reach}.`;
  }
  if (claim.id.startsWith("channel:hold-median") && claim.kind !== "unknown") {
    const label = num(text, /Median hold on (.+?) is/) ?? "your videos";
    const hold = num(text, /is (\d+%)/);
    if (!hold) return null;
    return `Viewers stick around for about **${hold}** of your ${formatLabel(label)}.`;
  }
  if (claim.kind === "unknown") return null;
  const cleaned = stripGuardrails(text);
  return cleaned || null;
}

/** "Not enough data yet" lines, merged so the creator reads one sentence. */
export function speakThinFormats(bundle: IntelligenceBundle): string | null {
  const thin = new Set<string>();
  for (const claim of bundle.unknowns) {
    if (claim.scope !== "channel") continue;
    if (/long-form/i.test(claim.text)) thin.add("long-form");
    else if (/Shorts/i.test(claim.text)) thin.add("Shorts");
  }
  if (thin.size === 0) return null;
  const which = [...thin].join(" and ");
  return `${which[0]!.toUpperCase()}${which.slice(1)} doesn’t have enough data for me to read yet — a few more uploads and I’ll have a proper take.`;
}

function pct(text: string | undefined, re: RegExp): number | null {
  const raw = text?.match(re)?.[1];
  return raw ? Number.parseFloat(raw) : null;
}

/** Two or three next moves, based on what the channel's facts point at. */
export function nextMoves(bundle: IntelligenceBundle): string[] {
  const channel = bundle.claims.filter((claim) => claim.scope === "channel");
  const ctr = channel.find((claim) => claim.id.startsWith("channel:ctr-median"))?.text;
  const hold = channel.find((claim) => claim.id.startsWith("channel:hold-median"))?.text;
  const browse = pct(ctr, /browse CTR ([\d.]+)%/);
  const search = pct(ctr, /search CTR ([\d.]+)%/);
  const held = pct(hold, /is (\d+)%/);
  const moves: string[] = [];
  if (browse != null && search != null && search < browse / 3) {
    moves.push(
      "**Get found in Search.** Browse likes you but Search barely sees you — try titles that use the exact words people type.",
    );
  }
  if (held != null && held < 50) {
    moves.push(
      "**Tighten the opening.** Get to the thing the title promised in the first few seconds — that’s where most people decide to stay.",
    );
  } else if (held != null) {
    moves.push(
      "**Your content holds people.** Lean into packaging — a clearer title and thumbnail gets that good content in front of more of them.",
    );
  }
  if (moves.length < 2) {
    moves.push(
      "**Make the title and thumbnail one promise.** The thumbnail shows it, the title says it, the first line delivers it.",
    );
  }
  if (moves.length < 3) {
    moves.push("**Pick one thing to test next video** — hook, title, or thumbnail — so you can actually tell what worked.");
  }
  return moves.slice(0, 3);
}

/** Craft advice for when channel facts are thin or Memory is off. */
export const CRAFT_MOVES = [
  "**Title and thumbnail are one promise.** The thumbnail shows it, the title says it, the first line delivers it.",
  "**Win the opening seconds.** Get to the value fast — that’s where people decide to stay or leave.",
  "**Test one thing at a time.** Hook, title, or thumbnail — change one per video so you know what moved.",
] as const;

export function bullets(lines: readonly string[]): string {
  return lines.map((line) => `- ${line}`).join("\n");
}
