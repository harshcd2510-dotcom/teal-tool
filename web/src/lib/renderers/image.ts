import { LlmBudgetError } from "@/lib/llm/types";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { currentMeterUserId } from "@/lib/metering/context";
import { reserveCreditSpend } from "@/lib/metering/credit-spend";
import { chargeHold, holdCredits, refundHold } from "@/lib/metering/credits";
import { UsageLimitError } from "@/lib/metering/errors";
import { poolStatus, recordBlocked, reserveSpend, settleSpend } from "@/lib/metering/ledger";
import { getObjectBytes, presignGet, putObject } from "@/lib/r2";
import { optimizePackageThumbBytes, PackageThumbOptimizeError } from "@/lib/videos/package-thumb-optimize";
import { packageThumbR2Key } from "@/lib/videos/package-thumb-view";
import {
  BEST_THUMB_CREDITS,
  bestCredits,
  faceChain,
  fallbackChain,
  IMAGE_MODELS,
  isPoolLow,
  standardStartModel,
  type ImageModelId,
  type ImageTier,
  type StandardImageModelId,
} from "./image-models";
import {
  bestThumbModel,
  buildFaceThumbnailPrompt,
  buildThumbnailPrompt,
  faceImageAvailable,
  imageGenerationDisabledReason,
  imageGenerationEnabled,
  imageModelAvailable,
  imageModelUsd,
  providerModelId,
  selectedImageRenderer,
  type ImageRendererId,
  type ThumbFace,
  type ThumbnailSpecInput,
  viaOpenRouter,
} from "./image-support";
import { generateImagesApiBytes } from "./images-api";
import { generateOpenRouterImageBytes, generateOpenRouterImagesApiBytes, type ReferenceImage } from "./openrouter-images";
import {
  generateReplicateImageBytes,
  ImageRenderError,
  retryTransient,
  sanitizeProviderDetail,
  userFacingImageError,
} from "./replicate";

export {
  buildThumbnailPrompt,
  GRAPHIC_ONLY_SUFFIX,
  imageGenerationDisabledReason,
  imageGenerationEnabled,
  IMAGE_RENDER_USD_PER_CALL,
  promptStaysGraphicOnly,
  selectedImageModel,
  selectedImageRenderer,
  type ImageRendererId,
  type ThumbFace,
  type ThumbnailSpecInput,
} from "./image-support";

export type ThumbRenderRequest = {
  videoId: string;
  packageId: string;
  spec: ThumbnailSpecInput;
  tier: ImageTier;
  /** Standard model for this slot. Best ignores it; its fallback starts at Grok. */
  model?: StandardImageModelId;
  /** Best with too few credits: "standard" makes a standard one (package default), "refuse" stops (Best · 4 button). */
  noCredits?: "standard" | "refuse";
  /**
   * The creator's face, resolved at render time (lib/identity/thumb-face.ts). Used only when the spec was
   * written for a face (`identity: "face_ready"`); otherwise the render stays graphic-only.
   */
  face?: ThumbFace | null;
};

export type ThumbRenderResult =
  | { status: "ready"; renderer: ImageRendererId; r2Key: string; model: ImageModelId; tier: ImageTier; creditsCharged: number; face: boolean }
  | { status: "deferred"; renderer: ImageRendererId; reason: string; creditsCharged: 0 };

type Bytes = { bytes: Buffer; contentType: string; usd?: number };

/** Prompt plus, for a face thumbnail, the R2 keys of the creator's photos. */
export type GenerateInput = { prompt: string; model: string; refKeys?: string[] };

export type ImageRenderDeps = {
  generate?: (id: ImageModelId, input: GenerateInput) => Promise<Bytes>;
  putObject?: typeof putObject;
  /** Removes a render that lost to the creator's own thumbnail (tests stub R2). */
  deleteObject?: (key: string) => Promise<unknown>;
  optimize?: typeof optimizePackageThumbBytes;
};

export const NOT_ENOUGH_CREDITS = notEnoughCredits(BEST_THUMB_CREDITS);

export function notEnoughCredits(credits: number): string {
  return `A best thumbnail needs ${credits} credits.`;
}
const DEV_BUDGET_REASON = "Development LLM budget reached. Generate stays deferred until you reset or override.";

export function imageGenerationBlockedMessage(result: ThumbRenderResult): string | null {
  return result.status === "ready" ? null : result.reason;
}

function providerModel(id: ImageModelId): string {
  return providerModelId(id);
}

/** Reference photo URLs live 10 minutes: long enough for one prediction, never stored. */
const REFERENCE_URL_SECONDS = 600;

async function referenceBytes(keys: string[]): Promise<ReferenceImage[]> {
  return Promise.all(
    keys.map(async (key) => {
      const object = await getObjectBytes(key);
      return { bytes: object.bytes, contentType: object.contentType?.startsWith("image/") ? object.contentType : "image/jpeg" };
    }),
  );
}

async function defaultGenerate(id: ImageModelId, input: GenerateInput): Promise<Bytes> {
  const config = IMAGE_MODELS[id];
  const refKeys = config.faceRefs ? (input.refKeys ?? []) : [];
  if (config.provider === "replicate") {
    const imageInputs = refKeys.length ? await Promise.all(refKeys.map((key) => presignGet(key, REFERENCE_URL_SECONDS))) : undefined;
    return generateReplicateImageBytes({ prompt: input.prompt, model: input.model, imageInputs });
  }
  if (config.provider === "openrouter") {
    const references = refKeys.length ? await referenceBytes(refKeys) : undefined;
    return generateOpenRouterImageBytes({ model: input.model, prompt: input.prompt, references });
  }
  if (viaOpenRouter(id)) {
    return generateOpenRouterImagesApiBytes({
      model: input.model,
      prompt: input.prompt,
      quality: config.openrouterQuality ?? "high",
      privacy: config.openrouterPrivacy,
    });
  }
  return generateImagesApiBytes({
    provider: config.provider,
    model: input.model,
    prompt: input.prompt,
    size: config.size,
    quality: config.quality,
  });
}

class AttemptError extends Error {
  readonly userMessage: string;
  readonly billed: boolean;

  constructor(userMessage: string, billed: boolean, detail: string) {
    super(detail);
    this.userMessage = userMessage;
    this.billed = billed;
  }
}

type FailureStage = "provider" | "download" | "optimize" | "upload";

/** What one render sends: the prompt and, for a face thumbnail, the creator's photo keys. */
type RenderJob = { prompt: string; refKeys?: string[] };

/** Ledger provider: an OpenAI model without an OpenAI key is billed by OpenRouter. */
function spendProvider(id: ImageModelId) {
  return viaOpenRouter(id) ? "openrouter" : IMAGE_MODELS[id].provider;
}

/**
 * One provider call → optimize → store. Returns what the provider billed when it says (OpenRouter), else
 * undefined. Throws AttemptError (with whether the provider billed us).
 */
async function attempt(id: ImageModelId, job: RenderJob, r2Key: string, deps: ImageRenderDeps): Promise<number | undefined> {
  let billed = false;
  let stage: FailureStage = "provider";
  try {
    const generated = await (deps.generate ?? defaultGenerate)(id, { prompt: job.prompt, model: providerModel(id), refKeys: job.refKeys });
    billed = true;
    stage = "optimize";
    const stored = await (deps.optimize ?? optimizePackageThumbBytes)(generated);
    stage = "upload";
    await retryTransient(() => (deps.putObject ?? putObject)(r2Key, stored.bytes, stored.contentType));
    return generated.usd;
  } catch (error) {
    if (!billed && error instanceof ImageRenderError && error.providerBilled) {
      billed = true;
      stage = "download";
    }
    const detail = error instanceof Error ? sanitizeProviderDetail(error.message) : "image render failed";
    const userMessage =
      error instanceof ImageRenderError || error instanceof PackageThumbOptimizeError
        ? error.userMessage
        : userFacingImageError(error);
    console.warn(
      "[thumb-render-failure]",
      JSON.stringify({
        model: id,
        renderer: selectedImageRenderer(),
        billed,
        stage,
        detail: safeErrorDetail(error),
      }),
    );
    throw new AttemptError(userMessage, billed, detail);
  }
}

type ChainOutcome = { ok: ImageModelId } | { stop: string } | { failed: string | null };

type StandardAttempt = { ok: true } | { stop: string } | { ok: false; billed: boolean; userMessage: string };

/** One standard model call, reserved on the usage pool (or as system spend when it is the free retry). */
/** Off the usage pool, as system spend: the free retry after a billed failure, or the free "Try my face". */
type FreeReason = "retry" | "face test" | null;

async function standardAttempt(id: ImageModelId, job: RenderJob, r2Key: string, deps: ImageRenderDeps, freeReason: FreeReason): Promise<StandardAttempt> {
  const free = freeReason !== null;
  const key = { provider: spendProvider(id), model: providerModel(id), task: "thumbnail" as const, tier: "instant" as const };
  let reservationId: string;
  try {
    const reservation = await reserveSpend({ ...key, estimatedUsd: imageModelUsd(id), promptTokens: 0, free });
    if (reservation === "cap") return { stop: "Image generation is paused." };
    reservationId = reservation.id;
  } catch (error) {
    if (error instanceof UsageLimitError) return { stop: error.message };
    if (error instanceof LlmBudgetError) {
      await recordBlocked({ ...key, estimatedUsd: imageModelUsd(id), promptTokens: 0, note: "image render refused before provider call" });
      return { stop: DEV_BUDGET_REASON };
    }
    throw error;
  }
  const note = freeReason ? `image render (free ${freeReason})` : "image render";
  try {
    const billedUsd = await attempt(id, job, r2Key, deps);
    await settleSpend(reservationId, { status: "ok", actualUsd: billedUsd ?? imageModelUsd(id), note });
    return { ok: true };
  } catch (error) {
    const failure = error as AttemptError;
    await settleSpend(reservationId, { status: "error", actualUsd: failure.billed ? imageModelUsd(id) : null, note: `${note}: ${failure.message}` });
    return { ok: false, billed: failure.billed, userMessage: failure.userMessage };
  }
}

/**
 * Standard models, in fallback order, each reserved on the usage pool before its call. One free retry per
 * render: when the provider billed a render we couldn't deliver, the same model runs once
 * more as system spend, not on the usage pool. (A billed best render needs none: its credits are refunded.)
 */
async function runStandardChain(
  chain: ImageModelId[],
  job: RenderJob,
  r2Key: string,
  deps: ImageRenderDeps,
  free = false,
): Promise<ChainOutcome> {
  let lastError: string | null = null;
  let retried = false;
  for (const id of chain) {
    if (!imageModelAvailable(id)) continue;
    let outcome = await standardAttempt(id, job, r2Key, deps, free ? "face test" : null);
    if (!("stop" in outcome) && !outcome.ok && outcome.billed && !retried) {
      retried = true;
      outcome = await standardAttempt(id, job, r2Key, deps, "retry");
    }
    if ("stop" in outcome) return outcome;
    if (outcome.ok) return { ok: id };
    lastError = outcome.userMessage;
  }
  return { failed: lastError };
}

type BestOutcome = { ok: true } | { ok: false; refused?: "credits" };

/** Holds the model's credits, tries it, charges only on success. Any failure refunds the hold. */
async function tryBest(userId: string, id: ImageModelId, job: RenderJob, r2Key: string, deps: ImageRenderDeps): Promise<BestOutcome> {
  const hold = await holdCredits({ userId, amount: bestCredits(id), reason: "best thumbnail" });
  if ("refused" in hold) return { ok: false, refused: "credits" };
  const spendId = await reserveCreditSpend({
    userId,
    provider: spendProvider(id),
    model: providerModel(id),
    task: "thumbnail",
    estimatedUsd: imageModelUsd(id),
    note: "best thumbnail",
  }).catch(() => null);
  if (!spendId) {
    await refundHold(hold.holdId);
    return { ok: false };
  }
  let billedUsd: number | undefined;
  try {
    billedUsd = await attempt(id, job, r2Key, deps);
  } catch (error) {
    const failure = error as AttemptError;
    await settleSpend(spendId, { status: "error", actualUsd: failure.billed ? imageModelUsd(id) : null, note: failure.message });
    await refundHold(hold.holdId);
    return { ok: false };
  }
  await settleSpend(spendId, { status: "ok", actualUsd: billedUsd ?? imageModelUsd(id), note: "best thumbnail" });
  await chargeHold(hold.holdId);
  return { ok: true };
}

/**
 * Renders one package thumbnail. Best: the first available best model's credits (GPT Image 2.5 Flare High
 * at 4 when there is an OpenAI key, else the best photo model); if it can't make it the credits are refunded
 * and the standard chain makes it from the usage pool. Standard:
 * the slot's model, then its fallbacks, from the usage pool (GPT Image Medium first when the pool is low),
 * with one free retry after a billed failure. The creator is never charged more than the price shown.
 *
 * Face thumbnails: when the spec was written for a face and `request.face` says the face
 * is allowed and approved right now, the creator's photos go to photo models only:
 * Best to the best photo model at its own credit price, standard (or a failed Best) to the standard photo
 * models on the usage pool. With no photo model available it renders graphic-only rather than invent a face.
 */
export async function renderThumbnail(request: ThumbRenderRequest, deps: ImageRenderDeps = {}): Promise<ThumbRenderResult> {
  const renderer = selectedImageRenderer();
  const deferred = (reason: string): ThumbRenderResult => ({ status: "deferred", renderer, reason, creditsCharged: 0 });
  if (!imageGenerationEnabled()) return deferred(imageGenerationDisabledReason());

  const face = request.face && request.spec.identity === "face_ready" && faceImageAvailable() ? request.face : null;
  const job: RenderJob = face
    ? { prompt: buildFaceThumbnailPrompt(request.spec, face), refKeys: face.refs.map((ref) => ref.r2Key) }
    : { prompt: buildThumbnailPrompt(request.spec) };
  const r2Key = packageThumbR2Key(request.videoId, request.packageId);
  const userId = currentMeterUserId();
  const ready = (model: ImageModelId, creditsCharged: number): ThumbRenderResult => ({
    status: "ready",
    renderer,
    r2Key,
    model,
    tier: IMAGE_MODELS[model].tier,
    creditsCharged,
    face: Boolean(face),
  });

  const standardChain = async () => {
    const preferred = request.tier === "best" ? "grok" : (request.model ?? "grok");
    const poolLow = userId ? isPoolLow(await poolStatus(userId)) : false;
    return fallbackChain(standardStartModel(preferred, poolLow));
  };

  const plainChain = async () => (face ? faceChain() : await standardChain());
  const bestModel = request.tier === "best" && userId ? bestThumbModel(Boolean(face)) : null;
  let chain: ImageModelId[];
  if (bestModel && userId) {
    const best = await tryBest(userId, bestModel, job, r2Key, deps);
    if (best.ok) return ready(bestModel, bestCredits(bestModel));
    if (best.refused === "credits" && request.noCredits === "refuse") return deferred(notEnoughCredits(bestCredits(bestModel)));
    // No credits, or the best model failed (credits refunded): the standard chain makes it.
    chain = await plainChain();
  } else {
    chain = await plainChain();
  }

  const outcome = await runStandardChain(chain, job, r2Key, deps);
  if ("ok" in outcome) return ready(outcome.ok, 0);
  if ("stop" in outcome) return deferred(outcome.stop);
  return deferred(outcome.failed ?? "Image generation isn't configured.");
}

export type FaceSampleResult = { status: "ready"; model: ImageModelId } | { status: "deferred"; reason: string };

/**
 * One "Try my face" sample: the face chain only, stored at `r2Key`. `free` books it as system spend (the
 * first run per photo set); otherwise it is reserved on the creator's usage pool like any standard render.
 */
export async function renderFaceSample(
  input: { spec: ThumbnailSpecInput; face: ThumbFace; r2Key: string; free: boolean },
  deps: ImageRenderDeps = {},
): Promise<FaceSampleResult> {
  if (!imageGenerationEnabled()) return { status: "deferred", reason: imageGenerationDisabledReason() };
  if (!faceImageAvailable()) return { status: "deferred", reason: "Face thumbnails aren't available right now." };
  const job: RenderJob = {
    prompt: buildFaceThumbnailPrompt(input.spec, input.face),
    refKeys: input.face.refs.map((ref) => ref.r2Key),
  };
  const outcome = await runStandardChain(faceChain(), job, input.r2Key, deps, input.free);
  if ("ok" in outcome) return { status: "ready", model: outcome.ok };
  if ("stop" in outcome) return { status: "deferred", reason: outcome.stop };
  return { status: "deferred", reason: outcome.failed ?? "Image generation failed." };
}
