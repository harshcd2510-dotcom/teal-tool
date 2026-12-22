import { DOCTOR_TITLE_MAX } from "./copy.ts";

/** First line of the first question, trimmed for the session list. */
export function doctorThreadTitle(question: string): string {
  const line = question.trim().split(/\n/)[0]?.trim() ?? "";
  return line.length > DOCTOR_TITLE_MAX ? `${line.slice(0, DOCTOR_TITLE_MAX - 1).trimEnd()}…` : line;
}

/** One calm line from a Markdown reply: no headings, bullets, emphasis or tables. */
export function previewLine(body: string): string {
  const line =
    body
      .split(/\n/)
      .map((part) =>
        part
          .replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*|\|)/, "")
          .replace(/[*_`|]/g, "")
          .trim(),
      )
      .find((part) => part.length > 0 && !/^-{3,}$/.test(part)) ?? "";
  return line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line;
}
