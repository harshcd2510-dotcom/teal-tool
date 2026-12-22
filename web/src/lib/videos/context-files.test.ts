import assert from "node:assert/strict";
import test from "node:test";
import { classifyContextFile, ingestContextFiles } from "./context-files.ts";
import { TEXT_EXCERPT_MAX } from "./pdf-excerpt.ts";
import { pdfWithLiteralText } from "./pdf-test-fixture.ts";

test("classifyContextFile maps common Context kinds", () => {
  assert.equal(classifyContextFile("notes.txt", "text/plain"), "text");
  assert.equal(classifyContextFile("talk.vtt", "text/vtt"), "transcript");
  assert.equal(classifyContextFile("brief.pdf", "application/pdf"), "pdf");
  assert.equal(classifyContextFile("notes.PDF", "application/octet-stream"), "pdf");
  assert.equal(classifyContextFile("ref.png", "image/png"), "image");
  assert.equal(classifyContextFile("board.webp", "image/webp"), "image");
  assert.equal(classifyContextFile("logo.svg", "image/svg+xml"), "other");
});

test("ingestContextFiles extracts a known PDF string into textExcerpt", async () => {
  const known = "TEAL AT-19 PDF excerpt marker";
  const file = new File([Uint8Array.from(pdfWithLiteralText(known))], "brief.pdf", { type: "application/pdf" });
  const result = await ingestContextFiles({ files: [file], userId: "user-at-19" });
  assert.equal(result.error, undefined);
  assert.equal(result.attachments.length, 1);
  assert.equal(result.attachments[0]?.kind, "pdf");
  assert.equal(result.attachments[0]?.r2Key, null);
  assert.match(result.attachments[0]?.textExcerpt ?? "", /TEAL AT-19 PDF excerpt marker/);
  assert.equal(result.attachments[0]?.stored, true);
});

test("ingestContextFiles rejects SVG even when declared as an image", async () => {
  const file = new File([Uint8Array.from(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))], "logo.svg", {
    type: "image/svg+xml",
  });
  const result = await ingestContextFiles({ files: [file], userId: "user-svg" });
  assert.match(result.error ?? "", /text, transcript|JPEG|PNG|WebP|image/i);
  assert.equal(result.attachments.length, 0);
});

test("ingestContextFiles rejects garbage PDF bytes", async () => {
  const file = new File([Uint8Array.from(Buffer.from("not-a-pdf %%%"))], "broken.pdf", {
    type: "application/pdf",
  });
  const result = await ingestContextFiles({ files: [file], userId: "user-at-19" });
  assert.match(result.error ?? "", /valid PDF/i);
  assert.equal(result.attachments.length, 0);
});

test("ingestContextFiles truncates PDF textExcerpt to 4000 chars", async () => {
  const known = `START-${"A".repeat(TEXT_EXCERPT_MAX)}-END`;
  const file = new File([Uint8Array.from(pdfWithLiteralText(known))], "long.pdf", { type: "application/pdf" });
  const result = await ingestContextFiles({ files: [file], userId: "user-at-19" });
  const excerpt = result.attachments[0]?.textExcerpt;
  assert.ok(excerpt);
  assert.equal(excerpt.length, TEXT_EXCERPT_MAX);
  assert.equal(excerpt.startsWith("START-"), true);
  assert.equal(excerpt.includes("-END"), false);
  assert.equal(result.attachments[0]?.excerptPartial, true);
});

const RICH_SRT = `1
00:00:00,000 --> 00:00:04,000
Look, if you want better packaging you have to say the promise in the first line?

2
00:00:04,000 --> 00:00:09,000
Here's the thing. I remember when this happened on my chess channel last winter.

3
00:00:09,000 --> 00:00:14,000
So first we cut the ramble. Second we keep the hook tight. The point is rhythm, not a forecast.

4
00:00:14,000 --> 00:00:20,000
Anyway let's talk vocabulary: packaging packaging packaging, promise, chess openings, tactic, endgame endgame endgame.
`;

test("ingestContextFiles derives voice claims from .srt and does not dump cues as excerpt", async () => {
  const file = new File([RICH_SRT], "talk.srt", { type: "application/x-subrip" });
  const result = await ingestContextFiles({ files: [file], userId: "user-voice" });
  assert.equal(result.error, undefined);
  assert.equal(result.attachments[0]?.kind, "transcript");
  assert.equal(result.attachments[0]?.textExcerpt, null);
  assert.ok((result.attachments[0]?.voice?.claims.length ?? 0) > 0);
  assert.equal(result.voiceIngests.length, 1);
  assert.equal(result.voiceIngests[0]?.parsed.cues.length, 4);
});

test("ingestContextFiles rejects an invalid caption file with an error", async () => {
  const file = new File(["not captions"], "talk.srt", { type: "text/plain" });
  const result = await ingestContextFiles({ files: [file], userId: "user-voice" });
  assert.ok(result.error);
  assert.equal(result.attachments.length, 0);
  assert.equal(result.voiceIngests.length, 0);
});

test("ingestContextFiles rejects unsupported file types without partial attachments", async () => {
  const good = new File(["hello"], "notes.txt", { type: "text/plain" });
  const bad = new File(["data"], "archive.zip", { type: "application/zip" });
  const result = await ingestContextFiles({ files: [good, bad], userId: "user-at-19" });
  assert.equal(result.attachments.length, 0);
  assert.match(result.error ?? "", /archive\.zip/);
});

test("ingestContextFiles rejects oversized files without partial attachments", async () => {
  const ok = new File(["small"], "notes.txt", { type: "text/plain" });
  const huge = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.bin", { type: "application/octet-stream" });
  const result = await ingestContextFiles({ files: [ok, huge], userId: "user-at-19" });
  assert.equal(result.attachments.length, 0);
  assert.match(result.error ?? "", /larger than 5 MB/);
});
