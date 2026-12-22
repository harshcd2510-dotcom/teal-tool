import type { IntelligenceClaim } from "../intelligence/types.ts";
import {
  VOICE_CLAIM_TEXT_MAX,
  VOICE_EVIDENCE_CHARS,
  VOICE_EVIDENCE_MAX,
  type ParsedCaptions,
  type VoiceClaimDraft,
  type VoiceClaimKey,
  type VoiceSource,
} from "./types.ts";

const STOPWORDS = new Set(
  `a an the and or but if in on at to for of as is was are were be been being it this that these those you your we our they their i me my mine with from by not no so just like really very can will would should about into over out up down then than too also here there what when where who how why which`.split(
    /\s+/,
  ),
);

function clip(text: string, max = VOICE_CLAIM_TEXT_MAX): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1)).replace(/\s+\S*$/, "")}…`;
}

function evidenceFrom(texts: string[]): string[] {
  const out: string[] = [];
  for (const raw of texts) {
    const piece = clip(raw, VOICE_EVIDENCE_CHARS);
    if (piece && !out.includes(piece)) out.push(piece);
    if (out.length >= VOICE_EVIDENCE_MAX) break;
  }
  return out;
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .match(/[a-z][a-z']{2,}/g)
    ?.filter((word) => !STOPWORDS.has(word) && !/^[ai]$/.test(word)) ?? [];
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

function claim(key: VoiceClaimKey, text: string, evidence: string[]): VoiceClaimDraft {
  return { key, text: clip(text), evidence: evidenceFrom(evidence) };
}

function hookWindow(parsed: ParsedCaptions): string {
  // A pasted script has no timing: its first ~40 words are the opening.
  if (parsed.cues.length === 0) return parsed.normalizedText.split(/\s+/).slice(0, 40).join(" ");
  const cues = parsed.cues.filter((cue) => cue.startMs <= 15_000).slice(0, 6);
  const picked = cues.length > 0 ? cues : parsed.cues.slice(0, 3);
  return picked.map((cue) => cue.text).join(" ");
}

export function deriveVoiceClaims(
  parsed: ParsedCaptions,
  meta: { filename: string; source: VoiceSource },
): VoiceClaimDraft[] {
  const spoken = parsed.normalizedText;
  const sentenceList = sentences(spoken);
  const wordList = words(spoken);
  const owned =
    meta.source !== "identity"
      ? "This Video’s caption Context"
      : parsed.format === "text"
        ? "Identity-owned script"
        : "Identity-owned captions";
  const fileNote = meta.filename;
  const drafts: VoiceClaimDraft[] = [];

  if (wordList.length < 20) {
    drafts.push(
      claim(
        "sample",
        `${owned} (${fileNote}) is too short to derive cadence or vocabulary. Upload a fuller .srt/.vtt of a video you published. Do not invent a speaking style.`,
        [spoken],
      ),
    );
    return drafts;
  }

  const freq = new Map<string, number>();
  for (const word of wordList) freq.set(word, (freq.get(word) ?? 0) + 1);
  const vocab = [...freq.entries()]
    .filter(([, n]) => n >= (wordList.length > 80 ? 2 : 1))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([word]) => word);
  if (vocab.length > 0) {
    drafts.push(
      claim(
        "vocabulary",
        `${owned}: recurring spoken terms include ${vocab.join(", ")}. These are from your uploaded captions, not a YouTube scrape and not a CTR claim.`,
        vocab.map((term) => {
          const hit = sentenceList.find((row) => row.toLowerCase().includes(term));
          return hit ?? term;
        }),
      ),
    );
  }

  const lengths = sentenceList.map((row) => row.split(/\s+/).filter(Boolean).length);
  const avg = lengths.length ? Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length) : 0;
  const shortShare =
    lengths.length > 0 ? Math.round((100 * lengths.filter((n) => n > 0 && n <= 8).length) / lengths.length) : 0;
  drafts.push(
    claim(
      "cadence",
      `${owned}: spoken sentences average ~${avg} words; ${shortShare}% are short punches (≤8 words). Use as rhythm, not as a retention forecast.`,
      sentenceList.slice(0, 3),
    ),
  );

  const opening = hookWindow(parsed);
  const openingLabel = parsed.cues.length > 0 ? "first ~15s" : "opening lines";
  const hookBits: string[] = [];
  if (/\?/.test(opening)) hookBits.push("opens with a question");
  if (/\b(if you|here's|heres|look|stop|wait)\b/i.test(opening)) hookBits.push("direct address / command");
  if (/\b(\d+|first|three|why)\b/i.test(opening)) hookBits.push("number or why-frame");
  drafts.push(
    claim(
      "hook",
      hookBits.length > 0
        ? `${owned}: ${openingLabel} ${hookBits.join("; ")}. Match this opening tendency only when it fits THIS topic.`
        : `${owned}: ${openingLabel} is a straight statement, not a question hook. Do not invent a 20–30s hook folklore.`,
      [opening],
    ),
  );

  if (parsed.cues.length > 0) {
    const cueDurations = parsed.cues.map((cue) => Math.max(0, cue.endMs - cue.startMs));
    const gaps = parsed.cues
      .slice(1)
      .map((cue, idx) => Math.max(0, cue.startMs - parsed.cues[idx].endMs))
      .filter((gap) => gap < 8_000);
    const medCue = median(cueDurations);
    const medGap = median(gaps);
    drafts.push(
      claim(
        "rhythm",
        `${owned}: median cue ${medCue ?? "n/a"} ms${medGap != null ? `, typical pause ${medGap} ms` : ""}. Timing from your file, not Analytics hold.`,
        parsed.cues.slice(0, 2).map((cue) => cue.text),
      ),
    );
  }

  const markers = spoken.match(/\b(so|anyway|here's the thing|the point is|let's|first|second|third)\b/gi) ?? [];
  drafts.push(
    claim(
      "structure",
      markers.length >= 3
        ? `${owned}: recurring signposts (${[...new Set(markers.map((m) => m.toLowerCase()))].slice(0, 5).join(", ")}). Keep structure explicit; do not copy another creator.`
        : `${owned}: few verbal signposts in this sample. Prefer clean beats over invented catchphrases.`,
      sentenceList.filter((row) => /\b(so|anyway|point is|let's|first)\b/i.test(row)).slice(0, 3),
    ),
  );

  const tokens = spoken.toLowerCase().match(/\b[a-z']+\b/g) ?? [];
  const self = tokens.filter((tok) => /^(i|i'm|im|me|my|we|our)$/.test(tok)).length;
  const selfShare = tokens.length ? Math.round((100 * self) / tokens.length) : 0;
  const storyHits = sentenceList.filter((row) => /\b(remember|story|happened|once|when i)\b/i.test(row));
  drafts.push(
    claim(
      "storytelling",
      storyHits.length > 0 || selfShare >= 4
        ? `${owned}: first-person share ~${selfShare}%${storyHits.length ? "; anecdote cues present" : ""}. Voice is yours; do not steal a reference creator’s script.`
        : `${owned}: low first-person share in this sample. Do not force a personal anecdote.`,
      storyHits.length > 0 ? storyHits : sentenceList.slice(0, 2),
    ),
  );

  return drafts;
}

export function pickEngineVoiceClaims(groups: VoiceClaimDraft[][]): VoiceClaimDraft[] {
  const nonempty = groups.filter((group) => group.length > 0);
  if (nonempty.length === 0) return [];
  const ranked = [...nonempty].sort((a, b) => {
    const aThin = a.some((row) => row.key === "sample") ? 0 : a.length;
    const bThin = b.some((row) => row.key === "sample") ? 0 : b.length;
    return bThin - aThin;
  });
  return ranked[0] ?? [];
}

export function toIntelligenceClaims(input: {
  drafts: VoiceClaimDraft[];
  scope: "identity" | "video";
  channelId?: string | null;
  videoId?: string | null;
  sourceIds?: string[];
  userId?: string;
}): IntelligenceClaim[] {
  const topicFor = (key: VoiceClaimKey): IntelligenceClaim["topic"] => {
    if (key === "hook" || key === "structure") return "structure";
    if (key === "sample") return "unknown";
    return "content";
  };
  return input.drafts.map((draft) => ({
    id: `voice:${input.scope}:${draft.key}`,
    kind: draft.key === "sample" ? "unknown" : "observation",
    scope: input.scope,
    topic: topicFor(draft.key),
    text: draft.text,
    provenance: {
      sourceType: "creator_transcript",
      sourceId: input.sourceIds?.[0],
      channelId: input.scope === "identity" ? undefined : input.channelId ?? undefined,
      userId: input.userId,
    },
    freshness: "owned_upload",
    evidence: draft.evidence,
  }));
}
