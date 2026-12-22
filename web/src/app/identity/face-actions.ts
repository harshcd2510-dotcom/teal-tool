"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { FACE_TEST_SAMPLES, faceTestIsFree, faceTestKey, type FaceTestRecord } from "@/lib/identity/face";
import { listIdentityFields, loadFaceCard, saveFaceApproval, saveFaceTest } from "@/lib/identity/store";
import { thumbFaceFrom } from "@/lib/identity/thumb-face";
import { meteredAction } from "@/lib/metering/session";
import { deleteIdentityObject, r2Configured, r2SetupMessage } from "@/lib/r2";
import { renderFaceSample } from "@/lib/renderers/image";

export type FaceActionState = { error?: string; ok?: boolean };

/** One sample per photo angle: a plain, honest test of the likeness, not a styled thumbnail. */
const SAMPLES = [
  {
    composition: "The creator looks straight at the camera with a calm, confident expression. Plain dark teal background. Large white text.",
    textOnThumb: "MY STORY",
  },
  {
    composition: "The creator at a three-quarter angle on the left third, pointing at a large glowing question mark on the right. Bright studio light.",
  },
  {
    composition: "The creator with a big genuine smile, arms raised in celebration. Warm orange background. Large text.",
    textOnThumb: "IT WORKED",
  },
] as const;

async function requireUserId() {
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." } as const;
  if (!process.env.DATABASE_URL) return { error: "Database is not configured." } as const;
  return { userId: session.user.id } as const;
}

function refreshFace() {
  revalidatePath("/identity");
  revalidatePath("/videos", "layout");
}

/**
 * "Try my face": three sample thumbnails from the current photos, one at a time. The first run for a
 * photo set is on us; later runs use the usage pool like any thumbnail.
 */
export async function tryMyFace(): Promise<FaceActionState> {
  return meteredAction(tryMyFaceImpl, (error) => ({ error }));
}

async function tryMyFaceImpl(): Promise<FaceActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  if (!r2Configured()) return { error: r2SetupMessage() };
  const userId = authz.userId;
  const [card, fields] = await Promise.all([loadFaceCard(userId), listIdentityFields(userId, "creative_thumb")]);
  if (!card.setId) return { error: "Add all three photos first." };

  // The test is about the photos, so it runs whatever "Your face" or the Creator switch says today.
  const face = thumbFaceFrom({
    refs: card.refs.map((ref) => ({ kind: ref.kind, r2Key: ref.r2Key })),
    cards: fields.map((row) => ({ card: row.card, key: row.key, value: row.value, provenance: row.provenance, locked: row.locked })),
  });
  if (!face) return { error: "Add all three photos first." };

  const free = faceTestIsFree(card.setId, card.test);
  const keys: string[] = [];
  let failure: string | null = null;
  for (let index = 0; index < FACE_TEST_SAMPLES; index++) {
    const key = faceTestKey(userId, index);
    const result = await renderFaceSample({ spec: SAMPLES[index]!, face, r2Key: key, free });
    if (result.status !== "ready") {
      failure = result.reason;
      break;
    }
    keys.push(key);
  }
  if (keys.length > 0) {
    const test: FaceTestRecord = { set: card.setId, keys, at: new Date().toISOString(), free };
    await saveFaceTest(userId, test);
  }
  refreshFace();
  if (failure) return { error: keys.length ? `Made ${keys.length} of ${FACE_TEST_SAMPLES}. ${failure}` : failure };
  return { ok: true };
}

/** "Looks like me" turns face thumbnails on for these photos. "Not me" clears the approval and the samples. */
export async function reviewMyFace(formData: FormData): Promise<FaceActionState> {
  const authz = await requireUserId();
  if ("error" in authz) return authz;
  const userId = authz.userId;
  const verdict = String(formData.get("verdict") ?? "");
  const card = await loadFaceCard(userId);
  if (verdict === "yes") {
    if (!card.setId || card.test?.set !== card.setId) return { error: "Try your face with these photos first." };
    await saveFaceApproval(userId, card.setId);
  } else if (verdict === "no") {
    await saveFaceApproval(userId, null);
    // Keep the run on record (it still counts as this photo set's free try), just without the samples.
    if (card.test) await saveFaceTest(userId, { ...card.test, keys: [] });
    if (r2Configured()) {
      await Promise.all(
        (card.test?.keys ?? []).map((key) =>
          key.startsWith(`identity/${userId}/test/`) ? deleteIdentityObject(key).catch(() => undefined) : undefined,
        ),
      );
    }
  } else {
    return { error: "Choose Looks like me or Not me." };
  }
  refreshFace();
  return { ok: true };
}
