import assert from "node:assert/strict";
import test from "node:test";
import { attachmentsBrief, collectDoctorFiles, readDoctorAttachments } from "./attachments.ts";

test("Channel Doctor reads attached text files for this question only", async () => {
  const form = new FormData();
  form.append("attachments", new File(["Q3 plan: two Shorts a week"], "plan.txt", { type: "text/plain" }));
  form.append("attachments", new File([], "empty.txt", { type: "text/plain" }));
  const files = collectDoctorFiles(form);
  assert.equal(files.length, 1);
  const read = await readDoctorAttachments(files);
  assert.equal(read.error, undefined);
  assert.deepEqual(read.attachments, [{ filename: "plan.txt", text: "Q3 plan: two Shorts a week" }]);
  assert.match(attachmentsBrief(read.attachments), /--- plan\.txt ---\nQ3 plan/);
  assert.equal(attachmentsBrief([]), "");
});

test("Channel Doctor refuses images, fake PDFs and too many files with a plain reason", async () => {
  const image = await readDoctorAttachments([new File(["x"], "face.png", { type: "image/png" })]);
  assert.match(image.error ?? "", /PDF or a text file/);
  const fakePdf = await readDoctorAttachments([new File(["not a pdf"], "deck.pdf", { type: "application/pdf" })]);
  assert.match(fakePdf.error ?? "", /doesn’t look like a PDF/);
  const many = await readDoctorAttachments(
    Array.from({ length: 4 }, (_, i) => new File(["a"], `n${i}.txt`, { type: "text/plain" })),
  );
  assert.match(many.error ?? "", /up to 3 files/);
});
