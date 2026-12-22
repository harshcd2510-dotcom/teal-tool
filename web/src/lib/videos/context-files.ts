import { safeErrorDetail } from "../log/safe-error.ts";
import { deleteObject, putObject, r2Configured } from "../r2.ts";
import { safeStorageFilename } from "../storage/safe-filename.ts";
import {
  UploadBytesError,
  sniffImageContentType,
  verifyPdfUploadBytes,
} from "../storage/upload-bytes.ts";
import { extractPdfTextExcerpt, TEXT_EXCERPT_MAX } from "./pdf-excerpt.ts";
import type { ContextAttachment } from "./production-package.ts";
import { deriveVoiceClaims } from "../voice/derive-claims.ts";
import { sha256Hex } from "../voice/hash.ts";
import { parseCaptions } from "../voice/parse-captions.ts";
import type { VoiceIngestPayload } from "../voice/types.ts";

const MAX_FILES = 5;
/** Desk context attachments, not package/YouTube thumbs. */
const MAX_BYTES = 5 * 1024 * 1024;

const TEXT_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "text/x-markdown",
]);

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function classifyContextFile(filename: string, contentType: string): ContextAttachment["kind"] {
  const lower = filename.toLowerCase();
  const type = contentType.toLowerCase();
  if (
    ALLOWED_IMAGE_TYPES.has(type) ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".png") ||
    lower.endsWith(".webp")
  ) {
    return "image";
  }
  if (type === "application/pdf" || lower.endsWith(".pdf")) return "pdf";
  if (
    TEXT_TYPES.has(type) ||
    lower.endsWith(".txt") ||
    lower.endsWith(".md") ||
    lower.endsWith(".csv") ||
    lower.endsWith(".json") ||
    lower.endsWith(".vtt") ||
    lower.endsWith(".srt")
  ) {
    if (lower.endsWith(".vtt") || lower.endsWith(".srt") || /transcript/i.test(filename)) {
      return "transcript";
    }
    return "text";
  }
  return "other";
}

function isCaptionFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower.endsWith(".srt") || lower.endsWith(".vtt");
}

export async function deleteContextUploads(attachments: ContextAttachment[]) {
  const keys = attachments.map((item) => item.r2Key).filter((key): key is string => Boolean(key));
  await rollbackUploadedKeys(keys);
}

function isAllowed(kind: ContextAttachment["kind"], contentType: string) {
  const type = contentType.toLowerCase();
  if (kind === "image") return ALLOWED_IMAGE_TYPES.has(type);
  if (kind === "pdf") return type === "application/pdf" || type === "application/octet-stream";
  if (kind === "text" || kind === "transcript") return true;
  return type.startsWith("text/") || type === "application/json";
}

function verifyContextFileBytes(kind: ContextAttachment["kind"], body: Buffer): string | null {
  if (kind === "image") {
    const sniffed = sniffImageContentType(body);
    if (!sniffed || !ALLOWED_IMAGE_TYPES.has(sniffed)) {
      throw new UploadBytesError("Use JPEG, PNG, or WebP for image attachments.");
    }
    return sniffed;
  }
  if (kind === "pdf") {
    verifyPdfUploadBytes(body);
    return "application/pdf";
  }
  return null;
}

async function rollbackUploadedKeys(keys: string[]) {
  if (keys.length === 0 || !r2Configured()) return;
  await Promise.allSettled(keys.map((key) => deleteObject(key)));
}

export async function ingestContextFiles(input: {
  files: File[];
  userId: string;
}): Promise<{ attachments: ContextAttachment[]; voiceIngests: VoiceIngestPayload[]; error?: string }> {
  const picked = input.files.filter((file) => file && file.size > 0).slice(0, MAX_FILES);
  if (picked.length === 0) return { attachments: [], voiceIngests: [] };

  const attachments: ContextAttachment[] = [];
  const voiceIngests: VoiceIngestPayload[] = [];
  const canUpload = r2Configured();
  const batch = crypto.randomUUID();
  const uploadedKeys: string[] = [];

  try {
    for (let index = 0; index < picked.length; index += 1) {
      const file = picked[index]!;
      if (file.size > MAX_BYTES) {
        throw new UploadBytesError(`${file.name} is larger than 5 MB.`);
      }
      const declaredType = (file.type || "application/octet-stream").toLowerCase();
      const kind = classifyContextFile(file.name, declaredType);
      if (!isAllowed(kind, declaredType) && kind === "other") {
        throw new UploadBytesError(
          `${file.name}: use text, transcript (.txt/.md/.vtt/.srt), PDF, or image.`,
        );
      }

      const body = Buffer.from(await file.arrayBuffer());
      let contentType = declaredType;
      try {
        const verified = verifyContextFileBytes(kind, body);
        if (verified) contentType = verified;
      } catch (error) {
        if (error instanceof UploadBytesError) throw error;
        throw new UploadBytesError(`${file.name}: file content does not match its type.`);
      }

      if (kind === "transcript" && isCaptionFilename(file.name)) {
        const parsed = parseCaptions({ filename: file.name, bytes: body });
        if (!parsed.ok) {
          throw new UploadBytesError(`${file.name}: ${parsed.error}`);
        }
        const claims = deriveVoiceClaims(parsed.parsed, {
          filename: file.name,
          source: "project_context",
        });
        const ingest: VoiceIngestPayload = {
          filename: file.name,
          contentType,
          format: parsed.parsed.format,
          contentSha256: sha256Hex(body),
          bytes: body,
          parsed: parsed.parsed,
          claims,
        };
        voiceIngests.push(ingest);

        let r2Key: string | null = null;
        if (canUpload) {
          const safeName = safeStorageFilename(file.name, `file-${index + 1}`);
          r2Key = `context/${input.userId}/${batch}/${safeName}-${index + 1}`;
          await putObject(r2Key, body, contentType);
          uploadedKeys.push(r2Key);
        }

        attachments.push({
          kind,
          filename: file.name,
          contentType,
          sizeBytes: file.size,
          r2Key,
          textExcerpt: null,
          excerptPartial: false,
          stored: Boolean(r2Key) || claims.length > 0,
          voice: {
            format: parsed.parsed.format,
            cueCount: parsed.parsed.cues.length,
            durationMs: parsed.parsed.durationMs,
            claims: claims.map((claim) => ({ key: claim.key, text: claim.text, evidence: claim.evidence })),
          },
        });
        continue;
      }

      let textExcerpt: string | null = null;
      let excerptPartial = false;
      if (kind === "text" || kind === "transcript") {
        const cleaned = body.toString("utf8").replace(/\u0000/g, "").trim();
        textExcerpt = cleaned ? cleaned.slice(0, TEXT_EXCERPT_MAX) : null;
        excerptPartial = Boolean(textExcerpt) && cleaned.length > TEXT_EXCERPT_MAX;
      } else if (kind === "pdf") {
        textExcerpt = await extractPdfTextExcerpt(body);
        excerptPartial = Boolean(textExcerpt && textExcerpt.length >= TEXT_EXCERPT_MAX);
      }

      let r2Key: string | null = null;
      if (canUpload) {
        const safeName = safeStorageFilename(file.name, `file-${index + 1}`);
        r2Key = `context/${input.userId}/${batch}/${safeName}-${index + 1}`;
        await putObject(r2Key, body, contentType);
        uploadedKeys.push(r2Key);
      }

      attachments.push({
        kind,
        filename: file.name,
        contentType,
        sizeBytes: file.size,
        r2Key,
        textExcerpt,
        excerptPartial,
        stored: Boolean(r2Key) || Boolean(textExcerpt),
      });
    }
  } catch (error) {
    await rollbackUploadedKeys(uploadedKeys);
    if (error instanceof UploadBytesError) {
      return { attachments: [], voiceIngests: [], error: error.userMessage };
    }
    console.error("Context upload failed", safeErrorDetail(error));
    return { attachments: [], voiceIngests: [], error: "Context upload failed." };
  }

  return { attachments, voiceIngests };
}

export function collectContextFiles(formData: FormData): File[] {
  const fromList = formData.getAll("contextFiles");
  const files: File[] = [];
  for (const item of fromList) {
    if (item instanceof File && item.size > 0) files.push(item);
  }
  return files;
}
