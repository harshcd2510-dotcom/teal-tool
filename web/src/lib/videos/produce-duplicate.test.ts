import assert from "node:assert/strict";
import test from "node:test";
import type { ContextAttachment } from "./production-package.ts";
import {
  contextAttachmentFingerprint,
  isSameProducePayload,
  unusedUploadsOnReuse,
} from "./produce-duplicate.ts";

function file(partial: Partial<ContextAttachment> & Pick<ContextAttachment, "filename">): ContextAttachment {
  return {
    kind: "text",
    contentType: "text/plain",
    sizeBytes: 12,
    r2Key: null,
    textExcerpt: "notes",
    stored: true,
    ...partial,
  };
}

test("same topic extras match even when R2 keys differ (double-submit of the same files)", () => {
  const first = [file({ filename: "brief.txt", r2Key: "context/u/batch-1/brief.txt-1", sizeBytes: 20 })];
  const second = [file({ filename: "brief.txt", r2Key: "context/u/batch-2/brief.txt-1", sizeBytes: 20 })];
  assert.equal(contextAttachmentFingerprint(first), contextAttachmentFingerprint(second));
  assert.equal(
    isSameProducePayload({ notes: "  hello ", sourceUrl: null, contextAttachments: first }, { notes: "hello", contextAttachments: second }),
    true,
  );
});

test("new notes or new files are not the same Produce payload", () => {
  const brief = [file({ filename: "brief.txt", sizeBytes: 20 })];
  const other = [file({ filename: "other.txt", sizeBytes: 20 })];
  assert.equal(
    isSameProducePayload({ notes: "first take", contextAttachments: brief }, { notes: "second take", contextAttachments: brief }),
    false,
  );
  assert.equal(
    isSameProducePayload({ notes: "same", contextAttachments: brief }, { notes: "same", contextAttachments: other }),
    false,
  );
  assert.equal(
    isSameProducePayload({ sourceUrl: "https://youtu.be/aaa" }, { sourceUrl: "https://youtu.be/bbb" }),
    false,
  );
});

test("unusedUploadsOnReuse discards the second batch only when the project was reused", () => {
  const uploaded = [file({ filename: "brief.txt", r2Key: "context/u/batch-2/brief.txt-1" })];
  assert.deepEqual(unusedUploadsOnReuse(true, uploaded), uploaded);
  assert.deepEqual(unusedUploadsOnReuse(false, uploaded), []);
});


test("Library selection is part of Produce identity, with order and duplicates normalized", () => {
  const a = { notes: null, libraryAttach: { itemIds: ["a", "b", "a"], collectionIds: ["c"] } };
  const same = { notes: null, libraryAttach: { itemIds: ["b", "a"], collectionIds: ["c"] } };
  assert.equal(isSameProducePayload(a, same), true);
  assert.equal(isSameProducePayload(a, { libraryAttach: { itemIds: ["a"], collectionIds: ["c"] } }), false);
  assert.equal(isSameProducePayload(a, {}), false);
  assert.equal(isSameProducePayload({}, { libraryAttach: { itemIds: [], collectionIds: [] } }), true);
});
