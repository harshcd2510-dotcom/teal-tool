import assert from "node:assert/strict";
import test from "node:test";
import { contextAttachmentStatus } from "./context-attachment-copy.ts";
import type { ContextAttachment } from "./production-package.ts";

const pdf: ContextAttachment = {
  kind: "pdf",
  filename: "brief.pdf",
  contentType: "application/pdf",
  sizeBytes: 12_000,
  r2Key: "context/u/brief.pdf",
  textExcerpt: "Q2 retention dropped after the paywall test",
  excerptPartial: true,
  stored: true,
};

test("PDF with extracted text is an excerpt, not whole-file understood", () => {
  const status = contextAttachmentStatus(pdf);
  assert.equal(status.summary, "Using an excerpt from this PDF");
  assert.match(status.details ?? "", /not the whole document/i);
  assert.doesNotMatch(status.summary ?? "", /\d{3,}/);
  assert.doesNotMatch(status.details ?? "", /chars loaded/i);
});

test("short text files still say they are in Useful Material", () => {
  const status = contextAttachmentStatus({
    kind: "text",
    filename: "notes.txt",
    contentType: "text/plain",
    sizeBytes: 40,
    r2Key: null,
    textExcerpt: "Ship the draft",
    stored: true,
  });
  assert.equal(status.summary, "Text is in Useful Material");
});

test("capped text files use excerpt copy without character counts", () => {
  const status = contextAttachmentStatus({
    kind: "text",
    filename: "dump.txt",
    contentType: "text/plain",
    sizeBytes: 4080,
    r2Key: null,
    textExcerpt: "x".repeat(4000),
    excerptPartial: true,
    stored: true,
  });
  assert.equal(status.summary, "Using an excerpt from this file");
  assert.doesNotMatch(status.details ?? "", /2,400|4000|4,000/);
});

test("owned caption files report derived voice evidence, not whole-file understood", () => {
  const status = contextAttachmentStatus({
    kind: "transcript",
    filename: "talk.srt",
    contentType: "application/x-subrip",
    sizeBytes: 200,
    r2Key: null,
    textExcerpt: null,
    stored: true,
    voice: {
      format: "srt",
      cueCount: 8,
      durationMs: 20000,
      claims: [{ key: "hook", text: "opens with a question", evidence: [] }],
    },
  });
  assert.equal(status.summary, "This Video Context — spoken notes derived (not Identity voice)");
  assert.match(status.details ?? "", /not a YouTube scrape/i);
  assert.match(status.details ?? "", /Not Identity/);
});

