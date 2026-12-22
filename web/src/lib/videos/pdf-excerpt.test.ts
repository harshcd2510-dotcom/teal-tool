import assert from "node:assert/strict";
import test from "node:test";
import { extractPdfTextExcerpt, sanitizeTextExcerpt, TEXT_EXCERPT_MAX } from "./pdf-excerpt.ts";
import { pdfWithLiteralText } from "./pdf-test-fixture.ts";

test("extractPdfTextExcerpt returns a known string from a minimal PDF", async () => {
  const excerpt = await extractPdfTextExcerpt(pdfWithLiteralText("Hello from the Research Pack PDF"));
  assert.match(excerpt ?? "", /Hello from the Research Pack PDF/);
});

test("extractPdfTextExcerpt returns null for empty or garbage bytes without throwing", async () => {
  assert.equal(await extractPdfTextExcerpt(new Uint8Array()), null);
  assert.equal(await extractPdfTextExcerpt(Buffer.from("garbage not a pdf")), null);
  assert.equal(await extractPdfTextExcerpt(Buffer.from("%PDF-1.4\nnot really")), null);
});

test("sanitizeTextExcerpt strips NULs/control chars, trims, and caps at 4000", () => {
  assert.equal(sanitizeTextExcerpt("  \u0000hi\u0007 there\u007F  "), "hi there");
  assert.equal(sanitizeTextExcerpt("\n\t"), null);
  const long = "x".repeat(TEXT_EXCERPT_MAX + 80);
  const sliced = sanitizeTextExcerpt(long);
  assert.equal(sliced?.length, TEXT_EXCERPT_MAX);
});

test("extractPdfTextExcerpt truncates to 4000 chars", async () => {
  const payload = `HEAD-${"B".repeat(TEXT_EXCERPT_MAX)}-TAIL`;
  const excerpt = await extractPdfTextExcerpt(pdfWithLiteralText(payload));
  assert.ok(excerpt);
  assert.equal(excerpt.length, TEXT_EXCERPT_MAX);
  assert.equal(excerpt.startsWith("HEAD-"), true);
  assert.equal(excerpt.includes("-TAIL"), false);
});
