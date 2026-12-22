import { r2Configured, r2SetupMessage } from "../r2.ts";
import { bestCandidates, bestCredits, IMAGE_MODEL_IDS, IMAGE_MODELS, type ImageModelId } from "./image-models.ts";
import { imagesApiKey } from "./images-api.ts";
import { openRouterApiKey } from "./openrouter-images.ts";

export const IMAGE_RENDERERS = ["none", "grok-imagine-2", "flux"] as const;
export type ImageRendererId = (typeof IMAGE_RENDERERS)[number];

export const DEFAULT_IMAGE_RENDERER: ImageRendererId = "grok-imagine-2";
export const DEFAULT_IMAGE_MODEL = "xai/grok-imagine-image-2";

export const GRAPHIC_ONLY_SUFFIX =
  "Graphic-only 16:9 YouTube thumbnail. No photoreal person, no human face, no creator likeness, no portrait. Objects, typography, and abstract graphics only.";

/** Grok (Replicate) cost per image; all model prices live in image-models.ts. */
export const IMAGE_RENDER_USD_PER_CALL = IMAGE_MODELS.grok.usd;

/** What a face thumbnail needs from Identity, resolved at render time (lib/identity/thumb-face.ts). */
export type ThumbFace = {
  refs: Array<{ kind: "front" | "three_quarter" | "smile"; r2Key: string }>;
  /** "Face size" from the Style card, when set. */
  faceSize: string | null;
  /** Style card lines ("Colors and motifs: navy and gold"), added to the prompt verbatim. */
  style: string[];
};

export type ThumbnailSpecInput = {
  promise?: string;
  composition?: string;
  textOnThumb?: string;
  genInstructions?: string;
  identity?: string;
  refKeys?: string[];
};

function flagOn(): boolean {
  const flag = process.env.TEAL_IMAGE_GENERATION?.trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "yes";
}

export function replicateApiToken(): string | undefined {
  const token = process.env.REPLICATE_API_TOKEN?.trim();
  return token || undefined;
}

export function isLiveImageRenderer(id: ImageRendererId): boolean {
  return id === "grok-imagine-2";
}

/** A model can run when its provider has a key. Providers without a key are skipped in the chain. */
export function imageModelAvailable(id: ImageModelId): boolean {
  const config = IMAGE_MODELS[id];
  if (config.provider === "replicate") return Boolean(replicateApiToken());
  if (config.provider === "openrouter") return Boolean(openRouterApiKey());
  return Boolean(imagesApiKey(config.provider)) || Boolean(config.openrouterModel && openRouterApiKey());
}

/** True when an OpenAI model has no OpenAI key and goes through OpenRouter instead. */
export function viaOpenRouter(id: ImageModelId): boolean {
  const config = IMAGE_MODELS[id];
  return config.provider === "openai" && !imagesApiKey("openai") && Boolean(config.openrouterModel);
}

/** What one render reserves: the OpenRouter route's live cost when that is the route. */
export function imageModelUsd(id: ImageModelId): number {
  return viaOpenRouter(id) && id === "flare-high" ? FLARE_OPENROUTER_USD : IMAGE_MODELS[id].usd;
}

/** openai/gpt-5.4-image-2 at Medium under deny: $0.033 billed in the 2026-10-08 live test, plus headroom. */
const FLARE_OPENROUTER_USD = 0.04;

/** The best model a thumbnail would use right now (photo models only when the face is in it), or null. */
export function bestThumbModel(face: boolean): ImageModelId | null {
  return bestCandidates(face).find(imageModelAvailable) ?? null;
}

/** Credits one Best thumbnail costs right now, or null when no best model can make it. */
export function bestThumbPrice(face: boolean): number | null {
  const id = bestThumbModel(face);
  return id ? bestCredits(id) : null;
}

/** The provider id a model call uses; env overrides for Grok and the photo models. */
export function providerModelId(id: ImageModelId): string {
  if (id === "grok") return selectedImageModel();
  if (viaOpenRouter(id)) return IMAGE_MODELS[id].openrouterModel!;
  if (id === "best-photo") return process.env.TEAL_BEST_PHOTO_MODEL?.trim() || IMAGE_MODELS["best-photo"].model;
  if (id === "face") return process.env.TEAL_FACE_IMAGE_MODEL?.trim() || IMAGE_MODELS.face.model;
  if (id === "face-replicate") return process.env.TEAL_FACE_REPLICATE_MODEL?.trim() || IMAGE_MODELS["face-replicate"].model;
  return IMAGE_MODELS[id].model;
}

/** True when at least one model that takes reference photos can run. */
export function faceImageAvailable(): boolean {
  return IMAGE_MODEL_IDS.some((id) => IMAGE_MODELS[id].faceRefs && imageModelAvailable(id));
}

export function anyImageProviderConfigured(): boolean {
  return IMAGE_MODEL_IDS.some(imageModelAvailable);
}

export function imageGenerationEnabled(): boolean {
  return flagOn() && anyImageProviderConfigured() && r2Configured() && isLiveImageRenderer(selectedImageRenderer());
}

export function selectedImageRenderer(): ImageRendererId {
  const raw = process.env.TEAL_IMAGE_RENDERER?.trim();
  if (raw === "replicate" || raw === "grok-imagine-2") return "grok-imagine-2";
  if (raw === "flux" || raw === "none") return raw;
  return DEFAULT_IMAGE_RENDERER;
}

export function selectedImageModel(): string {
  const raw = process.env.TEAL_IMAGE_MODEL?.trim();
  return raw || DEFAULT_IMAGE_MODEL;
}

/**
 * The video's promise is context, not a headline: models painted it on the image (live test 2026-10-08).
 * The only words on the image are `textOnThumb`, quoted exactly; with none, the image has no text.
 */
function promiseLine(promise?: string): string | null {
  return promise?.trim() ? `What the video is about (context only; do not write this on the image): ${promise.trim()}` : null;
}

function onImageTextLine(textOnThumb?: string): string {
  return textOnThumb?.trim()
    ? `The only text on the image: "${textOnThumb.trim()}", spelled exactly. No other words, titles or captions.`
    : "No text on the image.";
}

export function buildThumbnailPrompt(spec: ThumbnailSpecInput): string {
  const genInstructions = graphicOnlyGenInstructions(spec.genInstructions);
  const parts = [
    promiseLine(spec.promise),
    spec.composition,
    onImageTextLine(spec.textOnThumb),
    genInstructions,
  ].filter((part): part is string => Boolean(part?.trim()));
  const body = parts.join("\n").trim() || "YouTube thumbnail concept.";
  return `${body}\n\n${GRAPHIC_ONLY_SUFFIX}`;
}

const FACE_SIZE_LINES: Record<string, string> = {
  small: "Face size: small, about a fifth of the frame height, beside the main subject.",
  medium: "Face size: medium, head and shoulders, about a third of the frame.",
  large: "Face size: large, the face fills about half the frame.",
};

export const FACE_LIKENESS_RULES =
  "The attached photos are the creator of this channel. Put this same person in the thumbnail. Keep their face exactly: face shape, eyes, nose, mouth, skin tone, hair, facial hair and glasses. Do not beautify, slim, age, or change their ethnicity. Exactly one person; no other faces.";

/** A face thumbnail prompt: the spec, the likeness rules, face size and the Style card, built in code. */
export function buildFaceThumbnailPrompt(spec: ThumbnailSpecInput, face: ThumbFace): string {
  const size = face.faceSize ? FACE_SIZE_LINES[face.faceSize.trim().toLowerCase()] : undefined;
  const parts = [
    promiseLine(spec.promise),
    spec.composition,
    onImageTextLine(spec.textOnThumb),
    spec.genInstructions,
    FACE_LIKENESS_RULES,
    size ?? null,
    face.style.length ? `Style:\n${face.style.map((line) => `- ${line}`).join("\n")}` : null,
    "16:9 YouTube thumbnail. Photoreal face in sharp focus with a clear expression. Readable at phone size.",
  ].filter((part): part is string => Boolean(part?.trim()));
  return parts.join("\n").trim();
}

function graphicOnlyGenInstructions(raw?: string): string | null {
  if (!raw?.trim()) return null;
  const lower = raw.toLowerCase();
  if (
    /face\s*ref|identity\s*ref|likeness|portrait|creator\s+photo|three[- ]quarter|use the three/.test(
      lower,
    )
  ) {
    return null;
  }
  return raw.trim();
}

export function promptStaysGraphicOnly(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  if (!lower.includes("graphic-only")) return false;
  if (lower.includes("no photoreal person") && lower.includes("no creator likeness")) return true;
  return false;
}

export function imageGenerationDisabledReason(): string {
  if (!r2Configured()) return r2SetupMessage();
  if (!anyImageProviderConfigured()) {
    return "Image generation isn't configured. Thumbnail spec is stored; no provider spend.";
  }
  if (!flagOn()) {
    return "Image generation is off. Set TEAL_IMAGE_GENERATION=1 to enable Generate.";
  }
  if (!isLiveImageRenderer(selectedImageRenderer())) {
    return "This image renderer is not enabled yet. Thumbnail spec is stored; no provider spend.";
  }
  return "Image generation is not enabled. Thumbnail spec is stored; no provider spend.";
}
