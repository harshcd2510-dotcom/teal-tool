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
 * One client for the OpenAI-compatible Images API (`POST /v1/images/generations`).
 * OpenAI: GPT Image 2.5 Flare (developers.openai.com, image generation guide).
 */
export type ImagesApiProvider = "openai";

const BASE_URL: Record<ImagesApiProvider, string> = {
  openai: "https://api.openai.com/v1",
};

const KEY_ENV: Record<ImagesApiProvider, string> = {
  openai: "OPENAI_API_KEY",
};

/** Flare High can take ~30 s; leave headroom, but never hang a Produce. */
const REQUEST_TIMEOUT_MS = 150_000;

export function imagesApiKey(provider: ImagesApiProvider): string | undefined {
  const key = process.env[KEY_ENV[provider]]?.trim();
  return key || undefined;
}

export type ImagesApiInput = {
  provider: ImagesApiProvider;
  model: string;
  prompt: string;
  size?: string;
  quality?: "medium" | "high";
};

function requestBody(input: ImagesApiInput): Record<string, unknown> {
  const body: Record<string, unknown> = { model: input.model, prompt: input.prompt, n: 1 };
  if (input.size) body.size = input.size;
  // GPT Image models always return b64_json; `response_format` is not accepted.
  if (input.quality) body.quality = input.quality;
  body.output_format = "png";
  return body;
}

async function readErrorBody(response: Response): Promise<string> {
  try {
    return sanitizeProviderDetail(await response.text());
  } catch {
    return "";
  }
}

// The provider already billed, so a flaky download is retried (429 / 5xx / network) before it counts as a failure.
async function downloadBilledOnce(url: string, fetchImpl: typeof fetch): Promise<Buffer> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(OUTPUT_FETCH_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`output fetch HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    const detail = error instanceof Error ? sanitizeProviderDetail(error.message) : "output fetch failed";
    throw new ImageRenderError("Image generation failed.", detail, true);
  }
}

function downloadBilled(url: string, fetchImpl: typeof fetch): Promise<Buffer> {
  return retryTransient(() => downloadBilledOnce(url, fetchImpl), isRetryableOutputFetch);
}

export async function generateImagesApiBytes(
  input: ImagesApiInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ bytes: Buffer; contentType: string }> {
  const key = imagesApiKey(input.provider);
  if (!key) {
    throw new ImageRenderError("Image generation isn't configured.", `missing ${KEY_ENV[input.provider]}`);
  }
  let response: Response;
  try {
    response = await fetchImpl(`${BASE_URL[input.provider]}/images/generations`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(requestBody(input)),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const detail = error instanceof Error ? sanitizeProviderDetail(error.message) : "request failed";
    throw new ImageRenderError("Image generation failed.", detail);
  }
  if (!response.ok) {
    const detail = await readErrorBody(response);
    throw new ImageRenderError(userFacingImageError(null, response.status), detail || `HTTP ${response.status}`);
  }

  // From here the provider has billed us.
  let item: { b64_json?: unknown; url?: unknown } | undefined;
  try {
    const json = (await response.json()) as { data?: Array<{ b64_json?: unknown; url?: unknown }> };
    item = json.data?.[0];
  } catch {
    throw new ImageRenderError("Image generation failed.", "unreadable provider response", true);
  }
  let bytes: Buffer | null = null;
  if (typeof item?.b64_json === "string" && item.b64_json) {
    bytes = Buffer.from(item.b64_json, "base64");
  } else if (typeof item?.url === "string" && /^https:\/\//i.test(item.url)) {
    bytes = await downloadBilled(item.url, fetchImpl);
  }
  if (!bytes?.length) throw new ImageRenderError("Image generation failed.", "provider returned no image", true);
  return { bytes, contentType: sniffContentType(bytes, null) };
}
