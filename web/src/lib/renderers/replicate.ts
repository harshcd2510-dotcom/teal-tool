const REPLICATE_API_BASE = "https://api.replicate.com/v1";
const WAIT_SECONDS = 60;
/**
 * Photo predictions (Nano Banana, Nano Banana Pro) run 15-40 s. Hold the create call only briefly so it
 * returns the prediction id, then poll: a long held request can be dropped by a proxy after Replicate has
 * started (and billed) the prediction, leaving us nothing to poll (live test 2026-10-08).
 */
const PHOTO_WAIT_SECONDS = 5;
const POLL_INTERVAL_MS = 1_500;
const POLL_MAX_MS = 180_000;
const ERROR_SLICE = 240;
export const OUTPUT_FETCH_TIMEOUT_MS = 30_000;
const TRANSIENT_RETRY_ATTEMPTS = 3;
const TRANSIENT_RETRY_BACKOFF_MS = [500, 1_500] as const;

type SleepFn = (ms: number) => Promise<void>;

function defaultSleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

let retrySleep: SleepFn = defaultSleep;

/** Tests replace backoff so download/upload retries do not wait. Pass null to restore. */
export function setRendererRetrySleep(fn: SleepFn | null): void {
  retrySleep = fn ?? defaultSleep;
}

function sleep(ms: number) {
  return defaultSleep(ms);
}

export async function retryTransient<T>(
  run: () => Promise<T>,
  isRetryable: (error: unknown) => boolean = () => true,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < TRANSIENT_RETRY_ATTEMPTS; attempt++) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === TRANSIENT_RETRY_ATTEMPTS - 1) throw error;
      await retrySleep(TRANSIENT_RETRY_BACKOFF_MS[attempt]!);
    }
  }
  throw lastError;
}

export const THUMB_ASPECT_RATIO = "16:9";
/** Highest useful Grok Imagine long edge. YouTube wants large 16:9; this model has no 4K option. */
export const THUMB_RESOLUTION = "2k";
export const THUMB_QUALITY = "medium";

export class ImageRenderError extends Error {
  readonly userMessage: string;
  /** True when the prediction succeeded (provider billed) but we failed after it. */
  readonly providerBilled: boolean;

  constructor(userMessage: string, detail?: string, providerBilled = false) {
    super(detail || userMessage);
    this.name = "ImageRenderError";
    this.userMessage = userMessage;
    this.providerBilled = providerBilled;
  }
}

type ReplicatePrediction = {
  id?: string;
  status?: string;
  output?: unknown;
  error?: unknown;
  urls?: { get?: string };
};

export function parseReplicateModel(model: string): { owner: string; name: string } {
  const trimmed = model.trim();
  const parts = trimmed.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1] || parts.some((part) => part.includes(" "))) {
    throw new ImageRenderError("Image generation isn't configured.", "Invalid image model id");
  }
  return { owner: parts[0], name: parts[1] };
}

export function extractOutputUrl(output: unknown): string | null {
  if (typeof output === "string") {
    const url = output.trim();
    return /^https?:\/\//i.test(url) ? url : null;
  }
  if (Array.isArray(output)) {
    for (const item of output) {
      const url = extractOutputUrl(item);
      if (url) return url;
    }
    return null;
  }
  if (output && typeof output === "object" && "url" in output) {
    const url = (output as { url?: unknown }).url;
    if (typeof url === "string") return extractOutputUrl(url);
  }
  return null;
}

export function redactSecrets(text: string): string {
  return text
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/Authorization:\s*[^\r\n]+/gi, "Authorization: [redacted]")
    .replace(/r8_[A-Za-z0-9]+/g, "[redacted]")
    .replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/token[=:]\s*["']?[^"'&\s]+/gi, "token=[redacted]");
}

export function sanitizeProviderDetail(text: string): string {
  return redactSecrets(text).replace(/\s+/g, " ").trim().slice(0, ERROR_SLICE);
}

export function userFacingImageError(error: unknown, status?: number): string {
  if (error instanceof ImageRenderError) return error.userMessage;
  if (status === 401 || status === 403) {
    return "Image generation isn't configured. Thumbnail spec is stored; no provider spend.";
  }
  if (status === 429) return "Image generation is busy. Try Generate again.";
  return "Image generation failed.";
}

function isSuccess(status: string | undefined): boolean {
  return status === "succeeded" || status === "successful";
}

function isFailure(status: string | undefined): boolean {
  return status === "failed" || status === "canceled";
}

function predictionGetUrl(prediction: ReplicatePrediction): string | null {
  const url = prediction.urls?.get?.trim();
  if (url && /^https:\/\/api\.replicate\.com\//i.test(url)) return url;
  if (prediction.id?.trim()) {
    return `${REPLICATE_API_BASE}/predictions/${encodeURIComponent(prediction.id.trim())}`;
  }
  return null;
}

function failedPredictionMessage(prediction: ReplicatePrediction): string {
  const raw =
    typeof prediction.error === "string"
      ? prediction.error
      : prediction.error
        ? JSON.stringify(prediction.error)
        : "prediction failed";
  return sanitizeProviderDetail(raw);
}

async function readErrorBody(response: Response): Promise<string> {
  try {
    return sanitizeProviderDetail(await response.text());
  } catch {
    return "";
  }
}

async function replicateFetch(
  url: string,
  token: string,
  init: RequestInit,
): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

async function createPrediction(input: {
  token: string;
  owner: string;
  name: string;
  prompt: string;
  imageInputs?: string[];
}): Promise<ReplicatePrediction> {
  const url = `${REPLICATE_API_BASE}/models/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.name)}/predictions`;
  const response = await replicateFetch(url, input.token, {
    method: "POST",
    headers: {
      Prefer: `wait=${input.imageInputs?.length ? PHOTO_WAIT_SECONDS : WAIT_SECONDS}`,
      "Cancel-After": "3m",
    },
    body: JSON.stringify({ input: predictionInput(input) }),
  });

  if (!response.ok) {
    const detail = await readErrorBody(response);
    throw new ImageRenderError(userFacingImageError(null, response.status), detail || `HTTP ${response.status}`);
  }

  return (await response.json()) as ReplicatePrediction;
}

/**
 * Text-to-image models (Grok Imagine) take resolution and quality. Reference-image models (the face
 * path: Nano Banana's schema) take the creator's photos as `image_input` URLs instead.
 */
export function predictionInput(input: { prompt: string; imageInputs?: string[] }): Record<string, unknown> {
  if (input.imageInputs?.length) {
    return { prompt: input.prompt, image_input: input.imageInputs, aspect_ratio: THUMB_ASPECT_RATIO, output_format: "png" };
  }
  return { prompt: input.prompt, aspect_ratio: THUMB_ASPECT_RATIO, resolution: THUMB_RESOLUTION, quality: THUMB_QUALITY };
}

async function getPrediction(token: string, url: string): Promise<ReplicatePrediction> {
  const response = await replicateFetch(url, token, { method: "GET" });
  if (!response.ok) {
    const detail = await readErrorBody(response);
    throw new ImageRenderError(userFacingImageError(null, response.status), detail || `HTTP ${response.status}`);
  }
  return (await response.json()) as ReplicatePrediction;
}

async function waitForPrediction(token: string, initial: ReplicatePrediction): Promise<ReplicatePrediction> {
  let current = initial;
  const deadline = Date.now() + POLL_MAX_MS;
  while (true) {
    if (isSuccess(current.status)) return current;
    if (isFailure(current.status)) {
      throw new ImageRenderError("Image generation failed.", failedPredictionMessage(current));
    }
    const outputUrl = extractOutputUrl(current.output);
    if (outputUrl && current.status === "processing") {
      // Official file outputs can arrive before the terminal status.
      return current;
    }
    if (Date.now() >= deadline) {
      if (outputUrl) return current;
      // The prediction exists and may still finish (and bill); count it as billed so the ledger is honest.
      throw new ImageRenderError("Image generation timed out. Try Generate again.", "prediction wait exceeded", true);
    }
    const getUrl = predictionGetUrl(current);
    if (!getUrl) {
      throw new ImageRenderError("Image generation failed.", "prediction missing get url");
    }
    await sleep(POLL_INTERVAL_MS);
    try {
      // A dropped poll is not a failed prediction: retry it, and if polling stays down count it as billed.
      current = await retryTransient(() => getPrediction(token, getUrl));
    } catch (error) {
      const detail = error instanceof Error ? sanitizeProviderDetail(error.message) : "prediction poll failed";
      throw new ImageRenderError("Image generation failed.", `poll: ${detail}`, true);
    }
  }
}

export function sniffContentType(bytes: Buffer, reported: string | null): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  const header = reported?.split(";")[0]?.trim().toLowerCase() ?? "";
  return header.startsWith("image/") ? header : "image/png";
}

export function isRetryableOutputFetch(error: unknown): boolean {
  if (!(error instanceof ImageRenderError)) return true;
  const match = /^output fetch HTTP (\d+)$/.exec(error.message);
  if (match) {
    const status = Number(match[1]);
    return status === 429 || status >= 500;
  }
  if (error.message === "empty image bytes") return false;
  return true;
}

// The prediction already produced an output, so every failure here is after the provider billed.
async function fetchOutputBytesOnce(outputUrl: string): Promise<{ bytes: Buffer; contentType: string }> {
  let response: Response;
  let bytes: Buffer;
  try {
    response = await fetch(outputUrl, { signal: AbortSignal.timeout(OUTPUT_FETCH_TIMEOUT_MS) });
    if (!response.ok) {
      throw new ImageRenderError("Image generation failed.", `output fetch HTTP ${response.status}`, true);
    }
    bytes = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (error instanceof ImageRenderError) throw error;
    const detail = error instanceof Error ? sanitizeProviderDetail(error.message) : "output fetch failed";
    throw new ImageRenderError("Image generation failed.", detail, true);
  }
  if (!bytes.length) throw new ImageRenderError("Image generation failed.", "empty image bytes", true);
  return { bytes, contentType: sniffContentType(bytes, response.headers.get("content-type")) };
}

async function fetchOutputBytes(outputUrl: string): Promise<{ bytes: Buffer; contentType: string }> {
  return retryTransient(() => fetchOutputBytesOnce(outputUrl), isRetryableOutputFetch);
}

export async function generateReplicateImageBytes(input: {
  prompt: string;
  model: string;
  token?: string;
  /** Short-lived URLs of reference photos (face thumbnails). */
  imageInputs?: string[];
}): Promise<{ bytes: Buffer; contentType: string }> {
  const token = input.token?.trim() || process.env.REPLICATE_API_TOKEN?.trim();
  if (!token) {
    throw new ImageRenderError(
      "Image generation isn't configured. Thumbnail spec is stored; no provider spend.",
      "missing token",
    );
  }
  const { owner, name } = parseReplicateModel(input.model);
  const created = await createPrediction({ token, owner, name, prompt: input.prompt, imageInputs: input.imageInputs });
  const finished = await waitForPrediction(token, created);
  const outputUrl = extractOutputUrl(finished.output);
  if (!outputUrl) {
    throw new ImageRenderError("Image generation failed.", "provider returned no image url");
  }
  return fetchOutputBytes(outputUrl);
}
