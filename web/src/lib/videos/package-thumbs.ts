import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { runMetered } from "@/lib/metering/context";
import { deleteObject } from "@/lib/r2";
import { creditBalance } from "@/lib/metering/credits";
import { imageGenerationEnabled, renderThumbnail, type ImageRenderDeps } from "@/lib/renderers/image";
import { packageThumbPlan } from "@/lib/renderers/thumb-defaults";
import { bestThumbPrice } from "@/lib/renderers/image-support";
import { resolveThumbFace } from "@/lib/identity/thumb-face-server";
import { thumbPreference } from "./thumb-preference.ts";
import { safeErrorDetail } from "@/lib/log/safe-error";

function specObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** A worker that died mid-render gives up its claim after this long, so a retry can take the slot. */
const CLAIM_LEASE = "10 minutes";

/**
 * Home package thumbnails, rendered once after Produce finishes.
 * Each empty slot is claimed first (renderStatus deferred → rendering, with a lease), so Inngest and
 * the in-process run can both call this without paying twice. A failed slot is left "failed"
 * (no automatic retry); the creator can still Generate it by hand. If the creator uploaded or
 * generated a thumbnail meanwhile, theirs wins and this render's file is removed. Never throws.
 */
export async function renderHomePackageThumbs(
  videoId: string,
  userId: string,
  deps: ImageRenderDeps & { resolveFace?: typeof resolveThumbFace } = {},
): Promise<{ rendered: number }> {
  if (!imageGenerationEnabled()) return { rendered: 0 };
  return runMetered(userId, async () => {
    try {
      const db = getDb();
      const packages = await db.select().from(schema.packages).where(eq(schema.packages.videoId, videoId));
      if (!packages.length) return { rendered: 0 };
      const [pref, credits] = await Promise.all([thumbPreference(userId), creditBalance(userId)]);
      const face = await (deps.resolveFace ?? resolveThumbFace)(userId, videoId);
      const plan = packageThumbPlan({
        plan: pref.plan,
        alwaysBest: pref.alwaysBest,
        creditsLeft: credits.spendable,
        slots: packages,
        bestPrice: bestThumbPrice(Boolean(face)) ?? undefined,
      });

      const results = await Promise.all(
        packages.map(async (pkg) => {
          const slotPlan = plan[pkg.slot];
          if (!slotPlan) return false;
          const [claimed] = await db
            .update(schema.packages)
            .set({
              thumbSpecJson: sql`coalesce(${schema.packages.thumbSpecJson}, '{}'::jsonb) || jsonb_build_object('renderStatus', 'rendering', 'renderClaimedAt', now())`,
            })
            .where(
              and(
                eq(schema.packages.id, pkg.id),
                isNull(schema.packages.thumbR2Key),
                sql`(coalesce(${schema.packages.thumbSpecJson}->>'renderStatus', 'deferred') = 'deferred'
                  or (${schema.packages.thumbSpecJson}->>'renderStatus' = 'rendering'
                    and coalesce((${schema.packages.thumbSpecJson}->>'renderClaimedAt')::timestamptz, 'epoch') < now() - ${CLAIM_LEASE}::interval))`,
              ),
            )
            .returning({ id: schema.packages.id });
          if (!claimed) return false;

          const { renderClaimedAt: _claim, ...spec } = specObject(pkg.thumbSpecJson);
          void _claim;
          const result = await renderThumbnail(
            {
              videoId,
              packageId: pkg.id,
              spec: {
                promise: str(spec.promise),
                composition: str(spec.composition),
                textOnThumb: str(spec.textOnThumb),
                genInstructions: str(spec.genInstructions),
                identity: str(spec.identity),
              },
              tier: slotPlan.tier,
              model: slotPlan.tier === "standard" ? slotPlan.model : undefined,
              noCredits: "standard",
              face,
            },
            deps,
          );
          const next =
            result.status === "ready"
              ? { ...spec, renderStatus: "ready", renderer: result.renderer, imageTier: result.tier, imageModel: result.model, renderedFace: result.face }
              : { ...spec, renderStatus: "failed" };
          const [saved] = await db
            .update(schema.packages)
            .set({
              thumbSpecJson: next,
              ...(result.status === "ready" ? { thumbR2Key: result.r2Key } : {}),
            })
            .where(and(eq(schema.packages.id, pkg.id), isNull(schema.packages.thumbR2Key)))
            .returning({ id: schema.packages.id });
          if (!saved && result.status === "ready") {
            // The creator's own thumbnail landed first: keep it, drop ours.
            await (deps.deleteObject ?? deleteObject)(result.r2Key).catch((error) => {
              console.error("Could not delete a superseded package thumbnail", error instanceof Error ? error.message : error);
            });
            return false;
          }
          return result.status === "ready";
        }),
      );
      return { rendered: results.filter(Boolean).length };
    } catch (error) {
      console.error("Home package thumbnails failed", safeErrorDetail(error));
      return { rendered: 0 };
    }
  });
}
