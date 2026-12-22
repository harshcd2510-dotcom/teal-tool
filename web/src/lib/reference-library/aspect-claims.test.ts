import assert from "node:assert/strict";
import test from "node:test";
import { normalizeLibrarySelection } from "../videos/produce-duplicate.ts";
import { aspectClaims } from "./aspect-claims.ts";
import { parseLibraryAttachForm, parseLibraryPrefill } from "./attach.ts";
import type { PublicYoutubeMetadata, ReferenceItemRecord } from "./types.ts";

const NOW = new Date("2026-09-29T00:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const pub = (id: string, over: Partial<PublicYoutubeMetadata> = {}): PublicYoutubeMetadata => ({
  youtubeId: id, kind: "video", title: `Title ${id}`, description: null, thumbUrl: `https://i.ytimg.com/vi/${id}/hq.jpg`, channelTitle: "Chan",
  channelYoutubeId: "UC1", publishedAt: ago(30), durationS: 600, viewCount: 100, fetchedAt: NOW, expiresAt: ago(-10), fresh: true, ...over,
});
const item = (over: Partial<ReferenceItemRecord>): ReferenceItemRecord => ({
  id: "i", userId: "u", kind: "video", url: null, youtubeId: null, canonicalKey: null, title: null, notes: null, styleLabels: [],
  selected: false, collectionIds: [], evidenceClass: "reference", createdAt: NOW, updatedAt: NOW, ...over,
});

test("RL38 form parses itemId:aspect pairs; unknown aspects dropped; normalize sorts and dedupes", () => {
  const form = new FormData();
  form.append("libraryItemId", "a");
  form.append("libraryAspect", "a:title");
  form.append("libraryAspect", "a:thumbnail");
  form.append("libraryAspect", "a:script");
  form.append("libraryAspect", "a:title");
  const parsed = parseLibraryAttachForm(form);
  assert.deepEqual(normalizeLibrarySelection(parsed).aspects, { a: ["thumbnail", "title"] });
  assert.deepEqual(normalizeLibrarySelection({ itemIds: [], collectionIds: [] }).aspects, {});
});

test("RL38 video thumbnail + title aspects become reference claims with the thumb URL and title", () => {
  const video = item({ id: "v", kind: "video", youtubeId: "vid00000001" });
  const claims = aspectClaims({ items: [video], aspects: { v: ["thumbnail", "title"] }, publicByYoutubeId: { vid00000001: pub("vid00000001") }, discovered: [], now: NOW });
  assert.equal(claims.length, 2);
  assert.ok(claims.every((c) => c.scope === "reference"));
  assert.match(claims[0]!.text, /Thumbnail style reference/);
  assert.match(claims[0]!.text, /i\.ytimg\.com\/vi\/vid00000001/);
  assert.match(claims[1]!.text, /Title pattern reference/);
  assert.match(claims[1]!.text, /learn the structure, never reuse the wording/i);
});

test("RL38 channel aspects use top readings (≤4 thumbs, ≤8 titles) and format uses median length + cadence", () => {
  const channel = item({ id: "c", kind: "channel", youtubeId: "UC1" });
  const discovered = [
    ...[100, 200, 300, 400, 500, 600, 700, 800].map((views, i) => pub(`b${i}`, { viewCount: views, publishedAt: ago(20 + i * 7) })),
    ...[1, 2, 3, 4, 5].map((i) => pub(`hot${i}`, { viewCount: 5000 + i * 1000, publishedAt: ago(10) })),
  ];
  const claims = aspectClaims({ items: [channel], aspects: { c: ["thumbnail", "title", "format"] }, publicByYoutubeId: {}, discovered, now: NOW });
  const thumb = claims.find((c) => c.text.startsWith("Thumbnail"))!;
  assert.equal((thumb.text.match(/i\.ytimg/g) ?? []).length, 4);
  assert.match(thumb.text, /hot5/);
  const format = claims.find((c) => c.text.startsWith("Format"))!;
  assert.match(format.text, /about 10 min/);
  assert.match(format.text, /long-form/);
});

test("RL38 items without aspects produce no aspect claims", () => {
  assert.deepEqual(aspectClaims({ items: [item({ id: "x", youtubeId: "vid00000001" })], aspects: {}, publicByYoutubeId: { vid00000001: pub("vid00000001") }, discovered: [], now: NOW }), []);
});

test("RL41 thumbnail claim carries the vision style note when one exists", () => {
  const video = item({ id: "v", kind: "video", youtubeId: "vid00000001" });
  const claims = aspectClaims({
    items: [video], aspects: { v: ["thumbnail"] },
    publicByYoutubeId: { vid00000001: pub("vid00000001", { styleNote: "Close-up shocked face left, 3 huge yellow words right, dark teal background" }) },
    discovered: [], now: NOW,
  });
  assert.match(claims[0]!.text, /shocked face left, 3 huge yellow words/);
});

test("RL38 Library → Home prefill accepts only a real video id, an owned collection and a known aspect", () => {
  const owned = ["col-1"];
  assert.deepEqual(parseLibraryPrefill({ ref: "abcdefghijk", collection: "col-1", like: "title" }, owned), { youtubeId: "abcdefghijk", collectionId: "col-1", aspect: "title" });
  assert.deepEqual(parseLibraryPrefill({ ref: "abcdefghijk", collection: "col-1", like: "script" }, owned)?.aspect, "thumbnail");
  assert.equal(parseLibraryPrefill({ ref: "../etc", collection: "col-1", like: "title" }, owned), null);
  assert.equal(parseLibraryPrefill({ ref: "abcdefghijk", collection: "someone-else", like: "title" }, owned), null);
  assert.equal(parseLibraryPrefill({}, owned), null);
});

test("MINOR-4 channel Format uses its recent uploads, not its breakouts", () => {
  const channel = item({ id: "c", kind: "channel", youtubeId: "UC1" });
  const discovered = [
    // Recent uploads: ~20 min, every 7 days.
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => pub(`u${i}`, { durationS: 1200, viewCount: 1000, publishedAt: ago(8 + i * 7) })),
    // An old 3-minute outlier breakout.
    pub("old", { durationS: 181, viewCount: 90000, publishedAt: ago(200) }),
  ];
  const format = aspectClaims({ items: [channel], aspects: { c: ["format"] }, publicByYoutubeId: {}, discovered, now: NOW })[0]!;
  assert.match(format.text, /about 20 min/);
  assert.match(format.text, /every ~7 days/);
});
