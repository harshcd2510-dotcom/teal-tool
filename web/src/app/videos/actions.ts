"use server";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import {
  clipGenerationBlockedMessage,
  renderClipShot,
  selectedClipRenderer,
} from "@/lib/renderers/clip";
import {
  imageGenerationBlockedMessage,
  imageGenerationDisabledReason,
  imageGenerationEnabled,
  renderThumbnail,
  type ThumbnailSpecInput,
} from "@/lib/renderers/image";
import { resolveThumbFace } from "@/lib/identity/thumb-face-server";
import { getDb, schema } from "@/lib/db";
import { deleteObject, isOrphanUploadKey, putObject, r2Configured, r2SetupMessage } from "@/lib/r2";
import { choiceTenantForOwned, getOwnedVideo } from "@/lib/videos/access";
import { hydrateProduceProgress, isAllStagesReady } from "@/lib/videos/produce-progress";
import { optimizePackageThumbBytes, PackageThumbOptimizeError } from "@/lib/videos/package-thumb-optimize";
import {
  PACKAGE_THUMB_MAX_BYTES,
  packageThumbContentType,
  packageThumbR2Key,
  packageThumbTooLargeMessage,
} from "@/lib/videos/package-thumb";
import { resolveMatchYoutubeVideoId } from "@/lib/videos/publish";
import { linkPublishedVideo, recordPackageChoice } from "@/lib/videos/match-published";
import { eventForManualEdit } from "@/lib/intelligence/teal-choice-events";
import { persistTealChoiceEventsQuietly } from "@/lib/intelligence/teal-choice-record";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { meteredAction } from "@/lib/metering/session";
import { creditBalance } from "@/lib/metering/credits";
import { packageThumbPlan, standardModelForSlot } from "@/lib/renderers/thumb-defaults";
import { setAlwaysBestThumb, thumbPreference } from "@/lib/videos/thumb-preference";

async function requireOwnedVideo(videoId: string) {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  const owned = await getOwnedVideo(session.user.id, videoId);
  if (!owned) redirect("/");
  return owned;
}

export async function openFilmMode(formData: FormData) {
  const videoId = String(formData.get("videoId") ?? "");
  const parsedIdx = Number.parseInt(String(formData.get("idx") ?? "0"), 10);
  const idx = Number.isFinite(parsedIdx) && parsedIdx >= 0 ? parsedIdx : 0;
  if (!videoId) redirect("/");
  const owned = await requireOwnedVideo(videoId);
  if (owned.video.kind === "rescue") redirect(`/videos/${videoId}`);
  const progress = hydrateProduceProgress({
    produceProgressJson: owned.video.produceProgressJson,
    status: owned.video.status,
    researchJson: owned.video.researchJson,
    kitJson: owned.video.kitJson,
  });
  if (!isAllStagesReady(progress)) redirect(`/videos/${videoId}`);
  if (owned.video.status === "cut_ready" || owned.video.status === "producing") {
    const db = getDb();
    await db
      .update(schema.videos)
      .set({ status: "filming", updatedAt: new Date() })
      .where(eq(schema.videos.id, videoId));
  }
  redirect(`/videos/${videoId}/film?i=${idx}`);
}

export async function choosePackage(formData: FormData) {
  const videoId = String(formData.get("videoId") ?? "");
  const packageId = String(formData.get("packageId") ?? "");
  if (!videoId || !packageId) return;
  await requireOwnedVideo(videoId);
  const chosen = await recordPackageChoice(videoId, packageId);
  if (!chosen) return;
  redirect(`/videos/${videoId}?tab=thumbnail`);
}

export async function markMomentFilmed(formData: FormData) {
  const videoId = String(formData.get("videoId") ?? "");
  const momentId = String(formData.get("momentId") ?? "");
  if (!videoId || !momentId) return;
  const owned = await requireOwnedVideo(videoId);

  const db = getDb();
  const [moment] = await db
    .select()
    .from(schema.brollMoments)
    .where(and(eq(schema.brollMoments.id, momentId), eq(schema.brollMoments.videoId, videoId)))
    .limit(1);
  if (!moment || moment.kind !== "film") return;

  await db.transaction(async (tx) => {
    await tx
      .update(schema.brollMoments)
      .set({ status: "ready" })
      .where(eq(schema.brollMoments.id, moment.id));
    await tx.insert(schema.interventions).values({
      videoId,
      stage: "changed",
      block: "broll",
      actor: "user",
      afterJson: { momentId, status: "ready", kind: "film" },
    });
  });
  await persistTealChoiceEventsQuietly(
    [
      eventForManualEdit({
        videoId,
        block: "broll",
        artifactId: momentId,
        before: { status: moment.status },
        after: { status: "ready", kind: "film" },
      }),
    ],
    choiceTenantForOwned(owned),
  );

  redirect(`/videos/${videoId}?tab=edit`);
}

export async function generateBrollMoment(...args: Parameters<typeof generateBrollMomentImpl>): ReturnType<typeof generateBrollMomentImpl> {
  return meteredAction(() => generateBrollMomentImpl(...args), (error) => ({ error }));
}

async function generateBrollMomentImpl(
  _prev: { error?: string } | null,
  formData: FormData,
): Promise<{ error?: string }> {
  const videoId = String(formData.get("videoId") ?? "");
  const momentId = String(formData.get("momentId") ?? "");
  if (!videoId || !momentId) return { error: "Missing clip." };

  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  const owned = await getOwnedVideo(session.user.id, videoId);
  if (!owned) return { error: "Video not found." };

  const db = getDb();
  const [moment] = await db
    .select()
    .from(schema.brollMoments)
    .where(and(eq(schema.brollMoments.id, momentId), eq(schema.brollMoments.videoId, videoId)))
    .limit(1);
  if (!moment) return { error: "Clip not found." };
  if (moment.kind !== "generate") return { error: "This moment is filmed, not generated." };

  const rendered = await renderClipShot(moment.clipSpecJson ?? moment, selectedClipRenderer());
  const blocked = clipGenerationBlockedMessage(rendered);
  if (blocked || rendered.status !== "ready") {
    return { error: blocked ?? "Clip generation is not enabled. Shot spec is stored; no provider spend." };
  }

  try {
    await db.transaction(async (tx) => {
      await tx
        .update(schema.brollMoments)
        .set({
          status: "ready",
          clipR2Key: rendered.r2Key,
        })
        .where(eq(schema.brollMoments.id, momentId));
      await tx.insert(schema.interventions).values({
        videoId,
        stage: "changed",
        block: "broll",
        actor: "user",
        afterJson: { momentId, status: rendered.status, renderer: rendered.renderer },
      });
    });
    await persistTealChoiceEventsQuietly(
      [
        eventForManualEdit({
          videoId,
          block: "broll",
          artifactId: momentId,
          after: { status: rendered.status },
        }),
      ],
      choiceTenantForOwned(owned),
    );
  } catch (error) {
    console.error("Failed to save generated broll moment", safeErrorDetail(error));
    if (rendered.r2Key && r2Configured() && isOrphanUploadKey(rendered.r2Key, moment.clipR2Key)) {
      try {
        await deleteObject(rendered.r2Key);
      } catch (cleanupError) {
        console.error("Failed to delete orphan generated clip", safeErrorDetail(cleanupError));
      }
    }
    return { error: "Could not save clip. Try again." };
  }

  revalidatePath(`/videos/${videoId}`);
  return {};
}

export type PackageThumbActionState = { error?: string };

/** "Always include a best thumbnail?" — the one-time question on the Thumbnail tab and the Settings switch. */
export async function setBestThumbDefault(formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  await setAlwaysBestThumb(session.user.id, String(formData.get("value") ?? "") === "true");
  const videoId = String(formData.get("videoId") ?? "").trim();
  if (videoId) revalidatePath(`/videos/${videoId}`);
  revalidatePath("/settings");
}

function asThumbSpec(value: unknown): ThumbnailSpecInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const row = value as Record<string, unknown>;
  return {
    promise: typeof row.promise === "string" ? row.promise : undefined,
    composition: typeof row.composition === "string" ? row.composition : undefined,
    textOnThumb: typeof row.textOnThumb === "string" ? row.textOnThumb : undefined,
    genInstructions: typeof row.genInstructions === "string" ? row.genInstructions : undefined,
    identity: typeof row.identity === "string" ? row.identity : undefined,
    refKeys: Array.isArray(row.refKeys)
      ? row.refKeys.filter((item): item is string => typeof item === "string")
      : undefined,
  };
}

export async function generatePackageThumb(...args: Parameters<typeof generatePackageThumbImpl>): ReturnType<typeof generatePackageThumbImpl> {
  return meteredAction(() => generatePackageThumbImpl(...args), (error) => ({ error }));
}

/** Two Generate clicks cannot both render. A crashed request releases the claim after this long. */
const GENERATE_CLAIM_LEASE = "5 minutes";

async function generatePackageThumbImpl(
  _prev: PackageThumbActionState | null,
  formData: FormData,
): Promise<PackageThumbActionState> {
  const videoId = String(formData.get("videoId") ?? "").trim();
  const packageId = String(formData.get("packageId") ?? "").trim();
  if (!videoId || !packageId) return { error: "Missing package." };

  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  const owned = await getOwnedVideo(session.user.id, videoId);
  if (!owned) return { error: "Video not found." };
  if (!imageGenerationEnabled()) {
    return { error: imageGenerationDisabledReason() };
  }

  const db = getDb();
  const [pkg] = await db
    .select()
    .from(schema.packages)
    .where(and(eq(schema.packages.id, packageId), eq(schema.packages.videoId, videoId)))
    .limit(1);
  if (!pkg) return { error: "Package not found." };

  const [claimed] = await db
    .update(schema.packages)
    .set({
      thumbSpecJson: sql`coalesce(${schema.packages.thumbSpecJson}, '{}'::jsonb) || jsonb_build_object('generatingAt', now())`,
    })
    .where(
      and(
        eq(schema.packages.id, packageId),
        eq(schema.packages.videoId, videoId),
        sql`(${schema.packages.thumbSpecJson}->>'generatingAt' IS NULL OR (${schema.packages.thumbSpecJson}->>'generatingAt')::timestamptz < now() - ${GENERATE_CLAIM_LEASE}::interval)`,
      ),
    )
    .returning({ id: schema.packages.id });
  if (!claimed) return { error: "This thumbnail is already generating." };

  try {
    const spec = asThumbSpec(pkg.thumbSpecJson);
    const tier = String(formData.get("tier") ?? "") === "best" ? "best" : "standard";
    // A plain Generate uses the slot's standard model from the package defaults; "Best · 4" spends credits.
    const siblings = await db
      .select({ slot: schema.packages.slot, recommended: schema.packages.recommended })
      .from(schema.packages)
      .where(eq(schema.packages.videoId, videoId));
    const [pref, credits] = await Promise.all([thumbPreference(session.user.id), creditBalance(session.user.id)]);
    const slotPlan = packageThumbPlan({ plan: pref.plan, alwaysBest: pref.alwaysBest, creditsLeft: credits.spendable, slots: siblings })[pkg.slot];
    const rendered = await renderThumbnail({
      videoId,
      packageId,
      spec,
      tier,
      model: standardModelForSlot(slotPlan),
      noCredits: "refuse",
      face: await resolveThumbFace(session.user.id, videoId),
    });
    const blocked = imageGenerationBlockedMessage(rendered);
    if (blocked || rendered.status !== "ready") {
      return { error: blocked ?? "Image generation is not enabled. Thumbnail spec is stored; no provider spend." };
    }

    const previousSpec =
      pkg.thumbSpecJson && typeof pkg.thumbSpecJson === "object" && !Array.isArray(pkg.thumbSpecJson)
        ? (pkg.thumbSpecJson as Record<string, unknown>)
        : {};
    const { generatingAt: _generatingAt, ...specWithoutClaim } = previousSpec;
    void _generatingAt;
    const nextSpec = {
      ...specWithoutClaim,
      renderStatus: "ready",
      renderer: rendered.renderer,
      imageTier: rendered.tier,
      imageModel: rendered.model,
      renderedFace: rendered.face,
    };

    try {
      await db.transaction(async (tx) => {
        await tx
          .update(schema.packages)
          .set({ thumbR2Key: rendered.r2Key, thumbSpecJson: nextSpec })
          .where(eq(schema.packages.id, pkg.id));
        await tx.insert(schema.interventions).values({
          videoId,
          stage: "changed",
          block: "thumb",
          actor: "user",
          beforeJson: { packageId, thumbR2Key: pkg.thumbR2Key, renderStatus: asThumbSpec(pkg.thumbSpecJson) },
          afterJson: { packageId, thumbR2Key: rendered.r2Key, renderStatus: "ready", renderer: rendered.renderer },
        });
      });
      await persistTealChoiceEventsQuietly(
        [
          eventForManualEdit({
            videoId,
            block: "thumb",
            artifactId: packageId,
            optionId: pkg.slot,
            before: { hasThumb: Boolean(pkg.thumbR2Key) },
            after: { hasThumb: true, renderStatus: "ready" },
          }),
        ],
        choiceTenantForOwned(owned),
      );
    } catch (error) {
      console.error("Failed to save generated package thumb record", safeErrorDetail(error));
      if (r2Configured() && isOrphanUploadKey(rendered.r2Key, pkg.thumbR2Key)) {
        try {
          await deleteObject(rendered.r2Key);
        } catch (cleanupError) {
          console.error("Failed to delete orphan generated package thumb", safeErrorDetail(cleanupError));
        }
      }
      return { error: "Could not save thumbnail. Try again." };
    }

    await deleteReplacedPackageThumb(videoId, pkg.thumbR2Key, rendered.r2Key);
    revalidatePath(`/videos/${videoId}`);
    return {};
  } finally {
    // A failed release must not replace the result; the lease expires on its own.
    await db
      .update(schema.packages)
      .set({
        thumbSpecJson: sql`coalesce(${schema.packages.thumbSpecJson}, '{}'::jsonb) - 'generatingAt'`,
      })
      .where(and(eq(schema.packages.id, pkg.id), eq(schema.packages.videoId, videoId)))
      .catch((error: unknown) => console.error("Failed to release thumbnail claim", safeErrorDetail(error)));
  }
}

/** Each render/upload has its own key; the one it replaced is removed (best effort). */
async function deleteReplacedPackageThumb(videoId: string, previousKey: string | null, currentKey: string) {
  if (!previousKey || previousKey === currentKey || !r2Configured() || !previousKey.startsWith(`thumbs/${videoId}/`)) return;
  try {
    await deleteObject(previousKey);
  } catch (error) {
    console.error("Failed to delete replaced package thumb", safeErrorDetail(error));
  }
}

export async function uploadPackageThumb(
  _prev: PackageThumbActionState | null,
  formData: FormData,
): Promise<PackageThumbActionState> {
  const videoId = String(formData.get("videoId") ?? "").trim();
  const packageId = String(formData.get("packageId") ?? "").trim();
  if (!videoId || !packageId) return { error: "Missing package." };

  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  const owned = await getOwnedVideo(session.user.id, videoId);
  if (!owned) return { error: "Video not found." };
  if (!r2Configured()) return { error: r2SetupMessage() };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose a JPEG, PNG, or WebP image." };
  }
  if (file.size > PACKAGE_THUMB_MAX_BYTES) return { error: packageThumbTooLargeMessage() };
  const contentType = packageThumbContentType(file);
  if (!contentType) return { error: "Use JPEG, PNG, or WebP." };

  const db = getDb();
  const [pkg] = await db
    .select()
    .from(schema.packages)
    .where(and(eq(schema.packages.id, packageId), eq(schema.packages.videoId, videoId)))
    .limit(1);
  if (!pkg) return { error: "Package not found." };

  const key = packageThumbR2Key(videoId, packageId);
  let stored: { bytes: Buffer; contentType: string };
  try {
    stored = await optimizePackageThumbBytes({
      bytes: Buffer.from(await file.arrayBuffer()),
      contentType,
    });
  } catch (error) {
    return {
      error: error instanceof PackageThumbOptimizeError ? error.userMessage : "Use a valid JPEG, PNG, or WebP.",
    };
  }
  try {
    await putObject(key, stored.bytes, stored.contentType);
  } catch (error) {
    console.error("Failed to upload package thumb", safeErrorDetail(error));
    return { error: "Upload failed. Try again." };
  }

  try {
    await db.transaction(async (tx) => {
      // An automatic render still running for this slot sees the key and drops its own result.
      await tx
        .update(schema.packages)
        .set({
          thumbR2Key: key,
          thumbSpecJson: sql`coalesce(${schema.packages.thumbSpecJson}, '{}'::jsonb) - 'renderClaimedAt' || '{"renderStatus":"ready"}'::jsonb`,
        })
        .where(eq(schema.packages.id, pkg.id));
      await tx.insert(schema.interventions).values({
        videoId,
        stage: "changed",
        block: "thumb",
        actor: "user",
        beforeJson: { packageId, thumbR2Key: pkg.thumbR2Key },
        afterJson: { packageId, thumbR2Key: key },
      });
    });
    await persistTealChoiceEventsQuietly(
      [
        eventForManualEdit({
          videoId,
          block: "thumb",
          artifactId: packageId,
          optionId: pkg.slot,
          before: { hasThumb: Boolean(pkg.thumbR2Key) },
          after: { hasThumb: true, source: "upload" },
        }),
      ],
      choiceTenantForOwned(owned),
    );
  } catch (error) {
    console.error("Failed to save package thumb record", safeErrorDetail(error));
    if (r2Configured() && isOrphanUploadKey(key, pkg.thumbR2Key)) {
      try {
        await deleteObject(key);
      } catch (cleanupError) {
        console.error("Failed to delete orphan package thumb", safeErrorDetail(cleanupError));
      }
    }
    return { error: "Upload failed. Try again." };
  }

  await deleteReplacedPackageThumb(videoId, pkg.thumbR2Key, key);
  revalidatePath(`/videos/${videoId}`);
  return {};
}

export async function removePackageThumb(
  _prev: PackageThumbActionState | null,
  formData: FormData,
): Promise<PackageThumbActionState> {
  const videoId = String(formData.get("videoId") ?? "").trim();
  const packageId = String(formData.get("packageId") ?? "").trim();
  if (!videoId || !packageId) return { error: "Missing package." };

  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in first." };
  const owned = await getOwnedVideo(session.user.id, videoId);
  if (!owned) return { error: "Video not found." };

  const db = getDb();
  const [pkg] = await db
    .select()
    .from(schema.packages)
    .where(and(eq(schema.packages.id, packageId), eq(schema.packages.videoId, videoId)))
    .limit(1);
  if (!pkg) return { error: "Package not found." };
  if (!pkg.thumbR2Key) return {};

  const previousKey = pkg.thumbR2Key;
  await db.transaction(async (tx) => {
    await tx.update(schema.packages).set({ thumbR2Key: null }).where(eq(schema.packages.id, pkg.id));
    await tx.insert(schema.interventions).values({
      videoId,
      stage: "changed",
      block: "thumb",
      actor: "user",
      beforeJson: { packageId, thumbR2Key: previousKey },
      afterJson: { packageId, thumbR2Key: null },
    });
  });
  await persistTealChoiceEventsQuietly(
    [
      eventForManualEdit({
        videoId,
        block: "thumb",
        artifactId: packageId,
        optionId: pkg.slot,
        before: { hasThumb: true },
        after: { hasThumb: false },
      }),
    ],
    choiceTenantForOwned(owned),
  );

  if (r2Configured()) {
    const expectedPrefix = `thumbs/${videoId}/`;
    if (previousKey.startsWith(expectedPrefix)) {
      try {
        await deleteObject(previousKey);
      } catch (error) {
        console.error("Failed to delete package thumb object", safeErrorDetail(error));
      }
    } else {
      console.error("Refusing to delete package thumb with unexpected key", previousKey);
    }
  }

  revalidatePath(`/videos/${videoId}`);
  return {};
}

export async function matchPublishedVideo(formData: FormData) {
  const videoId = String(formData.get("videoId") ?? "");
  const youtubeVideoId = resolveMatchYoutubeVideoId(formData);
  if (!videoId || !youtubeVideoId) return;
  await requireOwnedVideo(videoId);
  await linkPublishedVideo(videoId, youtubeVideoId);
  redirect(`/videos/${videoId}?tab=results`);
}

export async function approveVideoLikeness(formData: FormData) {
  const videoId = String(formData.get("videoId") ?? "");
  if (!videoId) return;
  await requireOwnedVideo(videoId);
  const db = getDb();
  await db.transaction(async (tx) => {
    await tx
      .update(schema.videos)
      .set({ likenessApprovedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.videos.id, videoId));
    await tx.insert(schema.interventions).values({
      videoId,
      stage: "changed",
      block: "publish",
      actor: "user",
      afterJson: { likeness: "approved" },
    });
  });
  revalidatePath(`/videos/${videoId}`);
}
