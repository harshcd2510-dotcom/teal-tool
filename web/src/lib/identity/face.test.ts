import assert from "node:assert/strict";
import test from "node:test";
import { defaultIdentitySettings } from "./resolve.ts";
import { assembleIdentityInput } from "./assemble.ts";
import { faceApproved, faceCardStatus, faceSetId, faceTestIsFree, parseFaceTest, type FaceRefRecord } from "./face.ts";
import { thumbFaceFrom } from "./thumb-face.ts";
import { publishNeedsLikenessApproval } from "../engines/identity.ts";

const at = (iso: string) => new Date(iso);
const REFS: FaceRefRecord[] = [
  { kind: "front", r2Key: "identity/u/front", consentAt: at("2026-10-08T10:00:00Z") },
  { kind: "three_quarter", r2Key: "identity/u/three_quarter", consentAt: at("2026-10-08T10:01:00Z") },
  { kind: "smile", r2Key: "identity/u/smile", consentAt: at("2026-10-08T10:02:00Z") },
];

test("FC1 face set needs all three photos; replacing one changes the set", () => {
  assert.equal(faceSetId(REFS.slice(0, 2)), null);
  const set = faceSetId(REFS);
  assert.ok(set);
  assert.equal(faceSetId([...REFS].reverse()), set, "order does not matter");
  const replaced = REFS.map((ref) => (ref.kind === "smile" ? { ...ref, consentAt: at("2026-10-09T09:00:00Z") } : ref));
  assert.notEqual(faceSetId(replaced), set);
  assert.equal(faceApproved(faceSetId(replaced), set), false, "an old approval stops counting");
});

test("FC2 Face card status walks photos → try → review → approved", () => {
  const set = faceSetId(REFS)!;
  assert.equal(faceCardStatus({ setId: null, approvedSet: null, test: null }), "needs_photos");
  assert.equal(faceCardStatus({ setId: set, approvedSet: null, test: null }), "needs_test");
  const test1 = { set, keys: ["identity/u/test/0"], at: "", free: true };
  assert.equal(faceCardStatus({ setId: set, approvedSet: null, test: test1 }), "needs_review");
  assert.equal(faceCardStatus({ setId: set, approvedSet: null, test: { ...test1, keys: [] } }), "needs_test", "Not me");
  assert.equal(faceCardStatus({ setId: set, approvedSet: null, test: { ...test1, set: "old" } }), "needs_test");
  assert.equal(faceCardStatus({ setId: set, approvedSet: set, test: test1 }), "approved");
});

test("FC3 the first Try my face per photo set is free, later ones are not", () => {
  const set = faceSetId(REFS)!;
  assert.equal(faceTestIsFree(set, null), true);
  assert.equal(faceTestIsFree(set, { set, keys: [], at: "", free: true }), false, "even after Not me");
  assert.equal(faceTestIsFree(set, { set: "older", keys: ["k"], at: "", free: true }), true);
  assert.equal(parseFaceTest({ set, keys: ["a", 3], free: true })?.keys.length, 1);
  assert.equal(parseFaceTest("nope"), null);
});

test("FC4 assemble: photos reach engines only with the Face card approved", () => {
  const input = {
    settings: defaultIdentitySettings("u"),
    fields: [],
    refs: REFS.map(({ kind, r2Key }) => ({ kind, r2Key })),
  };
  assert.equal(assembleIdentityInput({ ...input, faceApproved: false }).refs.length, 0);
  assert.equal(assembleIdentityInput({ ...input, faceApproved: true }).refs.length, 3);
});

test("FC5 render face: all three photos plus face size and Style lines, else graphic-only", () => {
  const refs = REFS.map(({ kind, r2Key }) => ({ kind, r2Key }));
  assert.equal(thumbFaceFrom({ refs: refs.slice(0, 2) }), null);
  const face = thumbFaceFrom({
    refs,
    cards: [
      { card: "creative_thumb", key: "face_dominance", value: "Large", provenance: "creator_set", locked: false },
      { card: "creative_thumb", key: "colors_motifs", value: "Navy and gold", provenance: "creator_set", locked: false },
      { card: "creative_thumb", key: "avoid", value: ["Red arrows"], provenance: "creator_set", locked: false },
      { card: "channel", key: "topic", value: "Chess", provenance: "creator_set", locked: false },
    ],
  });
  assert.equal(face?.refs.length, 3);
  assert.equal(face?.faceSize, "Large");
  assert.deepEqual(face?.style, ["Colors and motifs: Navy and gold", "Never include: Red arrows"]);
});

test("FC6 Publish asks for likeness approval only when the chosen thumbnail was rendered with the face", () => {
  assert.equal(publishNeedsLikenessApproval({ thumbSpec: { renderedFace: true }, likenessApprovedAt: null }), true);
  assert.equal(publishNeedsLikenessApproval({ thumbSpec: { renderedFace: true }, likenessApprovedAt: new Date() }), false);
  assert.equal(publishNeedsLikenessApproval({ thumbSpec: { identity: "face_ready" }, likenessApprovedAt: null }), false);
  assert.equal(publishNeedsLikenessApproval({ thumbSpec: null, likenessApprovedAt: null }), false);
});
