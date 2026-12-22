import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {
  sniffImageContentType,
  sniffPdfContentType,
  verifyImageUploadBytes,
  verifyPdfUploadBytes,
  UploadBytesError,
} from "./upload-bytes.ts";

test("sniffImageContentType detects jpeg/png/webp magic", () => {
  assert.equal(sniffImageContentType(Buffer.from([0xff, 0xd8, 0xff, 0x00])), "image/jpeg");
  assert.equal(
    sniffImageContentType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/png",
  );
  const webp = Buffer.alloc(12);
  webp.write("RIFF", 0);
  webp.write("WEBP", 8);
  assert.equal(sniffImageContentType(webp), "image/webp");
  assert.equal(sniffImageContentType(Buffer.from("<svg></svg>")), null);
});

test("sniffPdfContentType requires a PDF header", () => {
  assert.equal(sniffPdfContentType(Buffer.from("%PDF-1.4")), true);
  assert.equal(sniffPdfContentType(Buffer.from("not-a-pdf")), false);
});

test("verifyImageUploadBytes rejects undecodable bytes", async () => {
  await assert.rejects(
    () => verifyImageUploadBytes(Buffer.from("not-an-image")),
    (error: unknown) => error instanceof UploadBytesError,
  );
});

test("verifyImageUploadBytes accepts a real png", async () => {
  const png = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } },
  })
    .png()
    .toBuffer();
  const verified = await verifyImageUploadBytes(png);
  assert.equal(verified.contentType, "image/png");
});

test("verifyPdfUploadBytes rejects non-pdf bytes", () => {
  assert.throws(() => verifyPdfUploadBytes(Buffer.from("%%%")), UploadBytesError);
});
