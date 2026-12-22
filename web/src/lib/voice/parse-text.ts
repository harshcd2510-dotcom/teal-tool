import type { ParsedCaptions } from "./types.ts";

/** A pasted or uploaded script the creator wrote. No timing, so no cues. */
export const MIN_VOICE_TEXT_WORDS = 80;
export const MAX_VOICE_TEXT_CHARS = 60_000;

export type ParseVoiceTextResult =
  | { ok: true; parsed: ParsedCaptions & { format: "text" } }
  | { ok: false; error: string };

export function parseVoiceText(raw: string): ParseVoiceTextResult {
  if (raw.includes("\u0000")) return { ok: false, error: "That doesn't look like text. Paste the script itself." };
  const text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (/<\s*(html|body|div|script|p)\b/i.test(text.slice(0, 2000))) {
    return { ok: false, error: "Paste the script as plain text, not a web page." };
  }
  if (text.length > MAX_VOICE_TEXT_CHARS) {
    return { ok: false, error: `Keep one script under ${MAX_VOICE_TEXT_CHARS.toLocaleString("en-US")} characters. Split a longer one in two.` };
  }
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < MIN_VOICE_TEXT_WORDS) {
    return { ok: false, error: `Paste at least ${MIN_VOICE_TEXT_WORDS} words of a script you wrote, so Teal has enough to learn from.` };
  }
  // Paragraph breaks become spaces: the profile reads it as one spoken piece.
  return { ok: true, parsed: { format: "text", cues: [], durationMs: 0, normalizedText: text.replace(/\s+/g, " ") } };
}
