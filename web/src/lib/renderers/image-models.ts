/**
 * Thumbnail image models, prices and fallback chains — the one place to change them.
 * ADR 2026-09-30 (usage pool, premium credits and billing): best = GPT Image 2.5 Flare (High),
 * paid with premium credits; standard = GPT Image 2.5 Medium and Grok Imagine Image 2.0, paid from
 * the usage pool. Muse Image was dropped 2026-10-07 (not served in India via OpenRouter; ADR
 * 2026-10-07). Prices checked 2026-10-01 (OpenAI, Replicate docs).
 * When a model's price moves, change it here (and the credit price if needed), not the credit value.
 *
 * Keys: Teal Tool runs on OpenRouter and Replicate; there is no OpenAI key.
 * Plain Best (Flare) runs through OpenRouter's newest GPT Image model under "deny data collection"
 *; every other route keeps the creator
 * privacy setting. GPT Image Medium stays off without an OpenAI key.
 *
 * Routing is by capability: `faceRefs` marks a model that takes the creator's photos,
 * `tier` marks best or standard. A face thumbnail only goes to photo models: Best to the first available
 * best photo model at its own `credits`, standard to the standard photo models. A plain thumbnail's Best is
 * the first available best model of any kind. A new model slots in by adding a row here.
 */

export const IMAGE_MODEL_IDS = ["flare-high", "best-photo", "gpt-medium", "grok", "face", "face-replicate"] as const;
export type ImageModelId = (typeof IMAGE_MODEL_IDS)[number];
export type ImageTier = "best" | "standard";
export const FACE_IMAGE_MODEL_IDS = ["best-photo", "face", "face-replicate"] as const;
export type FaceImageModelId = (typeof FACE_IMAGE_MODEL_IDS)[number];
export type StandardImageModelId = Exclude<ImageModelId, "flare-high" | FaceImageModelId>;
export type ImageProvider = "openai" | "replicate" | "openrouter";

export type ImageModelConfig = {
  tier: ImageTier;
  provider: ImageProvider;
  /** Provider model id. Grok's can be overridden with TEAL_IMAGE_MODEL. */
  model: string;
  /** OpenAI quality setting; ignored by other providers. */
  quality?: "medium" | "high";
  /** Requested size (Images API providers). */
  size?: string;
  /** Our cost per image in USD, used to reserve the usage-pool ledger (OpenRouter's billed cost settles it). */
  usd: number;
  /** OpenRouter slug for an OpenAI model, used when OPENAI_API_KEY is unset. */
  openrouterModel?: string;
  /** Effort level on OpenRouter's Images API (it offers low / medium / high, no X-high or Max). */
  openrouterQuality?: "low" | "medium" | "high";
  /** Per-model OpenRouter privacy: "deny" drops zero data retention (keeps no training) for this model only. */
  openrouterPrivacy?: "deny";
  /** Premium credits for one render (best tier only). Every button that spends them shows this first. */
  credits?: number;
  /** Takes the creator's photos as reference images: the only models a face thumbnail may use. */
  faceRefs?: boolean;
};

/** 16:9, multiples of 16, under OpenAI's 2560×1440 non-experimental limit. */
const OPENAI_THUMB_SIZE = "2048x1152";

export const IMAGE_MODELS: Record<ImageModelId, ImageModelConfig> = {
  // ~$0.062 output at 2048×1152 High plus prompt tokens; ADR budgets ~$0.07. Through OpenRouter
  // (openai/gpt-5.4-image-2, deny) at Medium the live test billed $0.033 for 1536×864
  // in 27 s with sharp text; usd follows the route (imageModelUsd).
  "flare-high": { tier: "best", provider: "openai", model: "gpt-image-2.5-flare", quality: "high", size: OPENAI_THUMB_SIZE, usd: 0.07, credits: 4, openrouterModel: "openai/gpt-5.4-image-2", openrouterQuality: "medium", openrouterPrivacy: "deny" },
  // ~$0.015 output at Medium plus prompt tokens; ADR budgets ~$0.03.
  "gpt-medium": { tier: "standard", provider: "openai", model: "gpt-image-2.5-flare", quality: "medium", size: OPENAI_THUMB_SIZE, usd: 0.03 },
  // Replicate bills $0.04 per output image (text-to-image, no input image).
  grok: { tier: "standard", provider: "replicate", model: "xai/grok-imagine-image-2", usd: 0.04 },
  // Best photo model: takes the creator's photos, so Best on a face thumbnail lands here. Replicate's Nano
  // Banana Pro (live 2026-10-08: held the likeness best, ~33 s at 2K, listed ~$0.15). OpenRouter's Gemini 3
  // Pro Image has no zero-retention endpoint. Credits keep Flare's margin. TEAL_BEST_PHOTO_MODEL overrides.
  "best-photo": { tier: "best", provider: "replicate", model: "google/nano-banana-pro", usd: 0.15, credits: 9, faceRefs: true },
  // Standard photo models. Gemini 2.5 Flash Image verified live 2026-10-08 ($0.039, 1344x768, likeness held); others until a live run; TEAL_FACE_IMAGE_MODEL / TEAL_FACE_REPLICATE_MODEL override.
  face: { tier: "standard", provider: "openrouter", model: "google/gemini-2.5-flash-image", usd: 0.04, faceRefs: true },
  "face-replicate": { tier: "standard", provider: "replicate", model: "google/nano-banana", usd: 0.039, faceRefs: true },
};

/** Premium credits for one best plain thumbnail on the default best model (Flare). */
export const BEST_THUMB_CREDITS = IMAGE_MODELS["flare-high"].credits!;

/** Credits a best render on `id` holds and charges. */
export function bestCredits(id: ImageModelId): number {
  return IMAGE_MODELS[id].credits ?? BEST_THUMB_CREDITS;
}

/** Best models that can make this thumbnail, in preference order: photo models only when the face is in it. */
export function bestCandidates(face: boolean): ImageModelId[] {
  return IMAGE_MODEL_IDS.filter((id) => IMAGE_MODELS[id].tier === "best" && (!face || IMAGE_MODELS[id].faceRefs));
}

/** Standard thumbnails start on the cheapest model (GPT Image Medium) once Today or This month has this much (percent) or less left. */
export const POOL_LOW_PERCENT = 20;

const NEXT: Record<ImageModelId, ImageModelId | null> = {
  "flare-high": "grok",
  "best-photo": "face",
  "gpt-medium": "grok",
  grok: "gpt-medium",
  face: "face-replicate",
  "face-replicate": "face",
};

/**
 * Standard photo models for a face thumbnail. Never a model that can't see the photos (it would invent a
 * stranger), and never a best model (those cost credits and only run through Best).
 */
export function faceChain(): ImageModelId[] {
  return IMAGE_MODEL_IDS.filter((id) => IMAGE_MODELS[id].faceRefs && IMAGE_MODELS[id].tier === "standard");
}

/** The models to try, in order, starting with `first`. */
export function fallbackChain(first: ImageModelId): ImageModelId[] {
  const chain: ImageModelId[] = [];
  for (let id: ImageModelId | null = first; id && !chain.includes(id); id = NEXT[id]) chain.push(id);
  return chain;
}

export function isPoolLow(status: { dayLeftPct: number; monthLeftPct: number }): boolean {
  return Math.min(status.dayLeftPct, status.monthLeftPct) <= POOL_LOW_PERCENT;
}

export function standardStartModel(model: StandardImageModelId, poolLow: boolean): StandardImageModelId {
  return poolLow ? "gpt-medium" : model;
}

export function isImageModelId(value: unknown): value is ImageModelId {
  return typeof value === "string" && (IMAGE_MODEL_IDS as readonly string[]).includes(value);
}
