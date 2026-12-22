import type { ContextAttachment } from "./production-package.ts";

const EXCERPT_CAP = 4000;

export type ContextAttachmentStatus = {
  summary: string | null;
  details: string | null;
};

function storedNote(file: ContextAttachment): string | null {
  if (file.r2Key) return "The full file is stored with this Video.";
  if (file.kind === "pdf" || file.kind === "image") {
    return "The full file is not stored yet (object storage is off).";
  }
  return null;
}

function isPartialExcerpt(file: ContextAttachment): boolean {
  if (file.excerptPartial === true) return true;
  return Boolean(file.textExcerpt && file.textExcerpt.length >= EXCERPT_CAP);
}

/** Honest Research-tray copy: excerpt, not “the whole file was understood.” No character counts. */
export function contextAttachmentStatus(file: ContextAttachment): ContextAttachmentStatus {
  const stored = storedNote(file);

  if (file.kind === "transcript" && file.voice?.claims && file.voice.claims.length > 0) {
    return {
      summary: "This Video Context — spoken notes derived (not Identity voice)",
      details: [
        "Teal uses bounded voice claims from this Video's .srt/.vtt. Not Identity. Not a raw cue dump. Not a YouTube scrape.",
        stored,
      ]
        .filter(Boolean)
        .join(" "),
    };
  }

  if (file.kind === "transcript") {
    return {
      summary: "Caption file attached",
      details: ["Voice claims were not derived from this file.", stored].filter(Boolean).join(" "),
    };
  }

  if (file.kind === "pdf" && file.textExcerpt) {
    return {
      summary: "Using an excerpt from this PDF",
      details: [
        "Research uses an excerpt, not the whole document. Full-document reading is not in this version.",
        stored,
      ]
        .filter(Boolean)
        .join(" "),
    };
  }

  if (file.textExcerpt && isPartialExcerpt(file)) {
    return {
      summary: "Using an excerpt from this file",
      details: [
        "Research uses an excerpt, not the whole file. Full-document reading is not in this version.",
        stored,
      ]
        .filter(Boolean)
        .join(" "),
    };
  }

  if (file.textExcerpt) {
    return { summary: "Text is in Useful Material", details: stored };
  }

  if (file.kind === "pdf" || file.kind === "image") {
    return {
      summary: file.r2Key ? "Stored with this Video" : "Bytes need object storage",
      details: stored,
    };
  }

  return { summary: stored, details: null };
}
