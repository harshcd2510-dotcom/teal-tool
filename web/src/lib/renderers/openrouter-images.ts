import { openRouterBilledUsd, openRouterProviderPreferences } from "../llm/chat-payload.ts";
import {
  ImageRenderError,
  isRetryableOutputFetch,
  OUTPUT_FETCH_TIMEOUT_MS,
  retryTransient,
  sanitizeProviderDetail,
  sniffContentType,
  userFacingImageError,
} from "./replicate.ts";

/**
 * Image generation through OpenRouter's chat completions (`modalities: ["image", "text"]`). Reference
 * photos go in as image parts, which is how a face thumbnail keeps the creator's likeness. The
 * creator's privacy setting (TEAL_OPENROUTER_PRIVACY) is sent as the provider preference, as for text.
 */

const OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
/** Image models can take ~30-60 s; leave headroom, but never hang a Produce. */
const REQUEST_TIMEOUT_MS = 150_000;

export function openRouterApiKey(): string | undefined {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  return key || undefined;
}

export type ReferenceImage = { bytes: Buffer; contentType: string };

export type OpenRouterImageInput = {
  model: string;
  prompt: string;
  /** Reference photos (the creator's face), sent before the prompt text. */
  references?: ReferenceImage[];
  /** "deny": this model only, drop zero data retention but keep no data collection. */
  privacy?: "deny";
};

export function openRouterImageBody(input: OpenRouterImageInput): Record<string, unknown> {
  const content: Array<Record<string, unknown>> = (input.references ?? []).map((ref) => ({
    type: "image_url",
    image_url: { url: `data:${ref.contentType};base64,${ref.bytes.toString("base64")}` },
  }));
  content.push({ type: "text", text: input.prompt });
  const body: Record<string, unknown> = {
    model: input.model,
    modalities: ["image", "text"],
    messages: [{ role: "user", content }],
    image_config: { aspect_ratio: "16:9" },
  };
  const preferred = openRouterProviderPreferences();
  const provider = input.privacy === "deny" && preferred ? { data_collection: "deny" as const } : preferred;
  if (provider) body.provider = provider;
  return body;
}

type ImagePart = { image_url?: { url?: unknown } | string; url?: unknown };

/** First image on the reply: `message.images[]` (data URL or https), else an image part in `content`. */
export function extractOpenRouterImage(json: unknown): string | null {
  const message = (json as { choices?: Array<{ message?: { images?: ImagePart[]; content?: unknown } }> })
    ?.choices?.[0]?.message;
  const parts: ImagePart[] = [
    ...(Array.isArray(message?.images) ? message.images : []),
    ...(Array.isArray(message?.content) ? (message.content as ImagePart[]) : []),
  ];
  for (const part of parts) {
    const raw = typeof part?.image_url === "string" ? part.image_url : (part?.image_url?.url ?? part?.url);
    if (typeof raw === "string" && /^(data:image\/|https:\/\/)/i.test(raw.trim())) return raw.trim();
  }
  return null;
}

function decodeDataUrl(url: string): Buffer | null {
  const match = /^data:image\/[a-z0-9.+-]+;base64,(.+)$/i.exec(url);
  return match ? Buffer.from(match[1]!, "base64") : null;
}

async function downloadBilledOnce(url: string, fetchImpl: typeof fetch): Promise<Buffer> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(OUTPUT_FETCH_TIMEOUT_MS) });
    if (!response.ok) throw new ImageRenderError("Image generation failed.", `output fetch HTTP ${response.status}`, true);
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (error instanceof ImageRenderError) throw error;
    const detail = error instanceof Error ? sanitizeProviderDetail(error.message) : "output fetch failed";
    throw new ImageRenderError("Image generation failed.", detail, true);
  }
}

export async function generateOpenRouterImageBytes(
  input: OpenRouterImageInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ bytes: Buffer; contentType: string; usd?: number }> {
  return requestImage(OPENROUTER_CHAT_URL, openRouterImageBody(input), extractOpenRouterImage, fetchImpl);
}

async function requestImage(
  url: string,
  body: Record<string, unknown>,
  extract: (json: unknown) => string | null,
  fetchImpl: typeof fetch,
): Promise<{ bytes: Buffer; contentType: string; usd?: number }> {
  const key = openRouterApiKey();
  if (!key) throw new ImageRenderError("Image generation isn't configured.", "missing OPENROUTER_API_KEY");
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const detail = error instanceof Error ? sanitizeProviderDetail(error.message) : "request failed";
    throw new ImageRenderError("Image generation failed.", detail);
  }
  if (!response.ok) {
    let detail = "";
    try {
      detail = sanitizeProviderDetail(await response.text());
    } catch {
      detail = "";
    }
    throw new ImageRenderError(userFacingImageError(null, response.status), detail || `HTTP ${response.status}`);
  }

  // A 200 reply may still carry no image (refusal or text-only answer); OpenRouter bills what it ran.
  let json: { usage?: { cost?: unknown } };
  try {
    json = (await response.json()) as { usage?: { cost?: unknown } };
  } catch {
    throw new ImageRenderError("Image generation failed.", "unreadable provider response", true);
  }
  const usd = openRouterBilledUsd(json.usage);
  const imageUrl = extract(json);
  if (!imageUrl) throw new ImageRenderError("Image generation failed.", "provider returned no image", true);
  const bytes = imageUrl.startsWith("data:")
    ? decodeDataUrl(imageUrl)
    : await retryTransient(() => downloadBilledOnce(imageUrl, fetchImpl), isRetryableOutputFetch);
  if (!bytes?.length) throw new ImageRenderError("Image generation failed.", "provider returned no image", true);
  return { bytes, contentType: sniffContentType(bytes, null), ...(usd !== undefined ? { usd } : {}) };
}

const OPENROUTER_IMAGES_URL = "https://openrouter.ai/api/v1/images";

export type OpenRouterImagesInput = {
  model: string;
  prompt: string;
  /** Effort level. OpenRouter picks its own when unset, which ran 77 s / $0.13 in the 2026-10-08 live test. */
  quality: "low" | "medium" | "high";
  privacy?: "deny";
};

/** OpenRouter's Images API body: explicit quality, 16:9 and a solid background (GPT Image can return transparency). */
export function openRouterImagesBody(input: OpenRouterImagesInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: input.model,
    prompt: input.prompt,
    n: 1,
    quality: input.quality,
    aspect_ratio: "16:9",
    background: "opaque",
  };
  const preferred = openRouterProviderPreferences();
  const provider = input.privacy === "deny" && preferred ? { data_collection: "deny" as const } : preferred;
  if (provider) body.provider = provider;
  return body;
}

/** First image on an Images API reply: `data[].b64_json`, else `data[].url`. */
export function extractOpenRouterImagesData(json: unknown): string | null {
  const first = (json as { data?: Array<{ b64_json?: unknown; url?: unknown; media_type?: unknown }> })?.data?.[0];
  if (typeof first?.b64_json === "string" && first.b64_json) {
    const type = typeof first.media_type === "string" && first.media_type.startsWith("image/") ? first.media_type : "image/png";
    return `data:${type};base64,${first.b64_json}`;
  }
  if (typeof first?.url === "string" && /^(data:image\/|https:\/\/)/i.test(first.url.trim())) return first.url.trim();
  return null;
}

/** Text-to-image through OpenRouter's Images API (plain Best on GPT Image), with the effort level set. */
export async function generateOpenRouterImagesApiBytes(
  input: OpenRouterImagesInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ bytes: Buffer; contentType: string; usd?: number }> {
  return requestImage(OPENROUTER_IMAGES_URL, openRouterImagesBody(input), extractOpenRouterImagesData, fetchImpl);
}
