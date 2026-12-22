import {
  MAX_VOICE_BYTES,
  MAX_VOICE_CUES,
  type ParseCaptionsResult,
  type ParsedCaptions,
  type CaptionCue,
  type CaptionFormat,
} from "./types.ts";

function isFiniteNonNegInt(value: number): boolean {
  return Number.isFinite(value) && !Number.isNaN(value) && value >= 0;
}

/** Parse one SRT/VTT clock token. Returns null on malformed / non-finite input. */
function parseOneTime(token: string): number | null {
  const raw = token.trim();
  if (!raw) return null;
  const parts = raw.split(":");
  if (parts.length === 3) {
    const [h, m, rest] = parts;
    const [s, frac = "0"] = rest.split(/[.,]/);
    return toMs(h, m, s, frac);
  }
  if (parts.length === 2) {
    const [m, rest] = parts;
    const [s, frac = "0"] = rest.split(/[.,]/);
    return toMs(undefined, m, s, frac);
  }
  return null;
}

function hasTimestampArrow(line: string): boolean {
  return line.includes("-->");
}

export function detectCaptionFormat(filename: string, text: string): CaptionFormat | null {
  const lower = filename.toLowerCase();
  const trimmed = text.trimStart();
  if (lower.endsWith(".vtt") || trimmed.startsWith("WEBVTT")) return "vtt";
  if (lower.endsWith(".srt")) return "srt";
  return null;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function toMs(h: string | undefined, m: string, s: string, frac: string): number | null {
  if (!/^\d{1,2}$/.test(m) || !/^\d{1,2}$/.test(s)) return null;
  if (h != null && h !== "" && !/^\d{1,2}$/.test(h)) return null;
  if (!/^\d{1,3}$/.test(frac)) return null;

  const hours = h ? Number(h) : 0;
  const minutes = Number(m);
  const seconds = Number(s);
  const millis = Number(frac.padEnd(3, "0").slice(0, 3));

  if (
    !isFiniteNonNegInt(hours) ||
    !isFiniteNonNegInt(minutes) ||
    !isFiniteNonNegInt(seconds) ||
    !isFiniteNonNegInt(millis)
  ) {
    return null;
  }
  if (minutes > 59 || seconds > 59) return null;

  const total = ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
  return isFiniteNonNegInt(total) ? total : null;
}

function parseTimes(line: string): { startMs: number; endMs: number } | null {
  const arrow = line.split("-->");
  if (arrow.length < 2) return null;
  const startMs = parseOneTime(arrow[0].trim().split(/\s+/)[0] ?? "");
  const endMs = parseOneTime(arrow[1].trim().split(/\s+/)[0] ?? "");
  if (
    startMs == null ||
    endMs == null ||
    !isFiniteNonNegInt(startMs) ||
    !isFiniteNonNegInt(endMs) ||
    endMs < startMs
  ) {
    return null;
  }
  return { startMs, endMs };
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

export function normalizeCueText(raw: string): string {
  const stripped = decodeEntities(raw)
    .replace(/<[^>]+>/g, " ")
    .replace(/\{\\an\d+\}/gi, " ")
    .replace(/♪/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped;
}

function skipNoteOrStyle(lines: string[], start: number): number {
  let i = start;
  const head = lines[i]?.trim() ?? "";
  if (!/^(NOTE|STYLE|REGION)\b/.test(head)) return start;
  i += 1;
  while (i < lines.length && lines[i].trim() !== "") i += 1;
  return i;
}

type CollectResult =
  | { ok: true; cues: CaptionCue[] }
  | { ok: false; error: string };

function collectCues(lines: string[]): CollectResult {
  const cues: CaptionCue[] = [];
  let i = 0;
  if (lines[0]?.startsWith("WEBVTT")) {
    i = 1;
    while (i < lines.length && lines[i].trim() !== "") i += 1;
  }

  while (i < lines.length) {
    while (i < lines.length && lines[i].trim() === "") i += 1;
    if (i >= lines.length) break;
    i = skipNoteOrStyle(lines, i);
    if (i >= lines.length) break;
    if (lines[i].trim() === "") continue;

    let line = lines[i];
    // SRT cue index line (digits only) — advance to the timing line.
    if (!hasTimestampArrow(line) && /^\d+$/.test(line.trim())) {
      i += 1;
      if (i >= lines.length) break;
      line = lines[i];
    }

    if (!hasTimestampArrow(line)) {
      // Non-timing junk between cues — skip the line.
      i += 1;
      continue;
    }

    const times = parseTimes(line);
    if (!times) {
      return {
        ok: false,
        error: "Caption file has a malformed timestamp. Fix the .srt/.vtt or re-export from YouTube Studio.",
      };
    }
    i += 1;
    const textLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== "") {
      if (!hasTimestampArrow(lines[i])) textLines.push(lines[i]);
      i += 1;
    }
    const text = normalizeCueText(textLines.join(" "));
    if (text) cues.push({ ...times, text });
  }
  return { ok: true, cues };
}

export function parseCaptions(input: {
  filename: string;
  bytes: Buffer | Uint8Array | string;
}): ParseCaptionsResult {
  const filename = input.filename.trim() || "upload";
  let buf: Buffer;
  if (typeof input.bytes === "string") buf = Buffer.from(input.bytes, "utf8");
  else buf = Buffer.isBuffer(input.bytes) ? input.bytes : Buffer.from(input.bytes);

  if (buf.length === 0) return { ok: false, error: "File is empty." };
  if (buf.length > MAX_VOICE_BYTES) return { ok: false, error: "Caption file must be 5 MB or smaller." };
  if (buf.includes(0)) return { ok: false, error: "Caption file looks binary. Use a .srt or .vtt text file." };

  const text = stripBom(buf.toString("utf8"));
  if (!text.trim()) return { ok: false, error: "File is empty." };

  const format = detectCaptionFormat(filename, text);
  if (!format) {
    return { ok: false, error: "Use a .srt or .vtt caption file you exported (YouTube Studio → Subtitles)." };
  }

  const lower = text.trimStart().toLowerCase();
  if (
    lower.startsWith("<!doctype") ||
    lower.startsWith("<html") ||
    /<ytd-/.test(lower) ||
    /ytinitialplayerresponse/i.test(text) ||
    (/timedtext/i.test(text) && /<transcript[\s>]/i.test(text))
  ) {
    return {
      ok: false,
      error: "That is not a caption file. Export .srt or .vtt from YouTube Studio. We do not scrape YouTube.",
    };
  }
  if (!text.includes("-->") && /^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(text.trim())) {
    return {
      ok: false,
      error: "Paste a downloaded .srt or .vtt — we do not scrape YouTube transcripts.",
    };
  }

  const collected = collectCues(text.split(/\r?\n/));
  if (!collected.ok) return collected;
  const { cues } = collected;
  if (cues.length === 0) {
    return {
      ok: false,
      error: "No timed captions found. Export a .srt or .vtt with timestamps from a video you published.",
    };
  }
  if (cues.length > MAX_VOICE_CUES) {
    return { ok: false, error: "Too many cues. Split the file or export one video at a time." };
  }

  const normalizedText = cues
    .map((cue) => cue.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (normalizedText.length < 8) {
    return { ok: false, error: "Transcript has no spoken text after cleaning." };
  }

  const durationMs = Math.max(...cues.map((cue) => cue.endMs));
  if (!isFiniteNonNegInt(durationMs)) {
    return { ok: false, error: "Caption file has invalid cue timing." };
  }

  const parsed: ParsedCaptions & { format: CaptionFormat } = { format, cues, durationMs, normalizedText };
  return { ok: true, parsed };
}

export function spokenPreview(text: string, max = 160): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1)).replace(/\s+\S*$/, "")}…`;
}
