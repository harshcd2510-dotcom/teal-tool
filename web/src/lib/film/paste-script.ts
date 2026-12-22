import type { FilmSection } from "@/components/film-mode";

/** Where the pasted script lives in the browser. Nothing is sent to a server. */
export const PASTED_SCRIPT_KEY = "teal-pasted-script";
/** A typical speaking pace, used for the time estimates on each part. */
const WORDS_PER_MINUTE = 150;

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function clock(totalS: number): string {
  const minutes = Math.floor(totalS / 60);
  const seconds = totalS % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Turns a pasted script into teleprompter parts. A line starting with `#` starts a new part and
 * names it; otherwise each blank-line-separated paragraph is a part. Plain text in, nothing lost.
 */
export function parsePastedScript(raw: string): FilmSection[] {
  const text = raw.replace(/\r\n?/g, "\n").trim();
  if (!text) return [];

  const parts: Array<{ title: string; body: string[] }> = [];
  const hasHeadings = /^#{1,6}\s+\S/m.test(text);

  if (hasHeadings) {
    let current: { title: string; body: string[] } | null = null;
    for (const line of text.split("\n")) {
      const heading = line.match(/^#{1,6}\s+(.*)$/);
      if (heading) {
        current = { title: heading[1].trim(), body: [] };
        parts.push(current);
      } else {
        if (!current) {
          current = { title: "Intro", body: [] };
          parts.push(current);
        }
        current.body.push(line);
      }
    }
  } else {
    for (const block of text.split(/\n\s*\n/)) {
      if (block.trim()) parts.push({ title: "", body: [block] });
    }
  }

  let startS = 0;
  return parts
    .map((part) => ({ title: part.title, body: part.body.join("\n").trim() }))
    .filter((part) => part.body || part.title)
    .map((part, idx) => {
      const estS = Math.max(5, Math.round((wordCount(part.body) / WORDS_PER_MINUTE) * 60));
      const section: FilmSection = {
        id: `pasted-${idx}`,
        idx,
        startLabel: clock(startS),
        estS,
        title: part.title || `Part ${idx + 1}`,
        talkingPoints: part.body,
        fullScript: part.body,
        visualCue: "",
        locked: false,
      };
      startS += estS;
      return section;
    });
}
