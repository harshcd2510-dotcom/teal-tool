import { IDENTITY_KINDS, type IdentityKind } from "./kinds.ts";

/**
 * Face card ("Try my face", then "Looks like me"). A face thumbnail needs all three photos and the
 * creator's approval of samples made from exactly those photos. Replacing a photo changes the set, so
 * an old approval stops counting without anyone resetting it.
 */

export type FaceRefRecord = { kind: IdentityKind; r2Key: string; consentAt: Date };

export type FaceTestRecord = {
  /** The photo set the samples were made from. */
  set: string;
  /** R2 keys of the sample thumbnails. */
  keys: string[];
  at: string;
  /** True when the run was the free one for this photo set. */
  free: boolean;
};

export type FaceCardStatus = "needs_photos" | "needs_test" | "needs_review" | "approved";

/** Samples per "Try my face" run, one per photo angle. */
export const FACE_TEST_SAMPLES = 3;

/** One id for the current three photos; null until all three exist. */
export function faceSetId(refs: readonly FaceRefRecord[]): string | null {
  const byKind = new Map(refs.map((ref) => [ref.kind, ref]));
  if (!IDENTITY_KINDS.every((kind) => byKind.has(kind))) return null;
  return IDENTITY_KINDS.map((kind) => {
    const ref = byKind.get(kind)!;
    return `${kind}:${ref.consentAt.getTime()}`;
  }).join("|");
}

export function parseFaceTest(value: unknown): FaceTestRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.set !== "string" || !Array.isArray(row.keys)) return null;
  const keys = row.keys.filter((key): key is string => typeof key === "string");
  return { set: row.set, keys, at: typeof row.at === "string" ? row.at : "", free: row.free === true };
}

export function faceApproved(setId: string | null, approvedSet: string | null | undefined): boolean {
  return Boolean(setId) && approvedSet === setId;
}

export function faceCardStatus(input: {
  setId: string | null;
  approvedSet: string | null | undefined;
  test: FaceTestRecord | null;
}): FaceCardStatus {
  if (!input.setId) return "needs_photos";
  if (faceApproved(input.setId, input.approvedSet)) return "approved";
  if (input.test?.set === input.setId && input.test.keys.length > 0) return "needs_review";
  return "needs_test";
}

/** The first "Try my face" for a photo set is on us; later runs use the usage pool. */
export function faceTestIsFree(setId: string, previous: FaceTestRecord | null): boolean {
  return !previous || previous.set !== setId;
}

export function faceTestKey(userId: string, index: number): string {
  return `identity/${userId}/test/${index}`;
}
