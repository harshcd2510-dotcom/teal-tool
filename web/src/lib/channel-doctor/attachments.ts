import { extractPdfTextExcerpt, sanitizeTextExcerpt } from "../videos/pdf-excerpt.ts";
import { verifyPdfUploadBytes } from "../storage/upload-bytes.ts";
import { classifyContextFile } from "../videos/context-files.ts";
import { DOCTOR_ATTACH_MAX_BYTES, DOCTOR_ATTACH_MAX_FILES } from "./copy.ts";

/**
 * Files attached to one Channel Doctor question. Read in memory for this answer only: no storage, no
 * Memory. Text and PDF; anything else is refused with a plain reason.
 */

const EXCERPT_MAX = 6000;

export type DoctorAttachment = { filename: string; text: string };

export function collectDoctorFiles(formData: FormData): File[] {
  return formData
    .getAll("attachments")
    .filter((item): item is File => item instanceof File && item.size > 0);
}

export async function readDoctorAttachments(
  files: File[],
): Promise<{ attachments: DoctorAttachment[]; error?: string }> {
  if (files.length > DOCTOR_ATTACH_MAX_FILES) {
    return { attachments: [], error: `Attach up to ${DOCTOR_ATTACH_MAX_FILES} files per question.` };
  }
  const attachments: DoctorAttachment[] = [];
  for (const file of files) {
    if (file.size > DOCTOR_ATTACH_MAX_BYTES) return { attachments: [], error: `${file.name} is larger than 5 MB.` };
    const kind = classifyContextFile(file.name, file.type || "application/octet-stream");
    const body = new Uint8Array(await file.arrayBuffer());
    let text: string | null = null;
    if (kind === "pdf") {
      try {
        verifyPdfUploadBytes(Buffer.from(body));
      } catch {
        return { attachments: [], error: `${file.name} doesn’t look like a PDF.` };
      }
      text = await extractPdfTextExcerpt(body, EXCERPT_MAX);
      if (!text) return { attachments: [], error: `Couldn’t read text from ${file.name}. Try a text PDF.` };
    } else if (kind === "text" || kind === "transcript") {
      text = sanitizeTextExcerpt(new TextDecoder().decode(body), EXCERPT_MAX);
    } else {
      return { attachments: [], error: `${file.name}: attach a PDF or a text file.` };
    }
    if (text) attachments.push({ filename: file.name.slice(0, 120), text });
  }
  return { attachments };
}

/** The attachment text as Channel Doctor reads it, after the channel context. */
export function attachmentsBrief(attachments: DoctorAttachment[]): string {
  if (attachments.length === 0) return "";
  return [
    "Files the creator attached to this question (read them; quote them when useful):",
    ...attachments.map((file) => `--- ${file.filename} ---\n${file.text}`),
  ].join("\n\n");
}
