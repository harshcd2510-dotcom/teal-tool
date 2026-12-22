/**
 * Serverless-safe PDF text extract for Context attachments.
 * Uses unpdf's bundled PDF.js (no canvas / native binaries).
 */
import { extractText } from "unpdf";

export const TEXT_EXCERPT_MAX = 4000;

/** Strip NULs and other C0 controls except tab / LF / CR, then trim and cap. */
export function sanitizeTextExcerpt(raw: string, maxChars = TEXT_EXCERPT_MAX): string | null {
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxChars);
  return cleaned || null;
}

export async function extractPdfTextExcerpt(
  body: Uint8Array,
  maxChars = TEXT_EXCERPT_MAX,
): Promise<string | null> {
  try {
    const { text } = await extractText(new Uint8Array(body), { mergePages: true });
    return sanitizeTextExcerpt(text, maxChars);
  } catch {
    return null;
  }
}
