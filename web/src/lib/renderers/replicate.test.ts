import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import {
  extractOutputUrl,
  generateReplicateImageBytes,
  parseReplicateModel,
  redactSecrets,
  sanitizeProviderDetail,
  setRendererRetrySleep,
  sniffContentType,
  userFacingImageError,
  ImageRenderError,
  THUMB_ASPECT_RATIO,
  THUMB_QUALITY,
  THUMB_RESOLUTION,
} from "./replicate.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const OUTPUT_URL = "https://replicate.delivery/pbxt/example.png";

beforeEach(() => {
  setRendererRetrySleep(async () => undefined);
});

afterEach(() => {
  setRendererRetrySleep(null);
});

function succeededPrediction(): Response {
  return new Response(
    JSON.stringify({
      id: "pred_1",
      status: "succeeded",
      output: OUTPUT_URL,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function mockReplicateFetch(handlers: {
  output: (init?: RequestInit) => Response | Promise<Response>;
}): { fetchImpl: typeof fetch; predictionPosts: number; outputGets: number } {
  const counts = { predictionPosts: 0, outputGets: 0 };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/models/xai/grok-imagine-image-2/predictions") && init?.method === "POST") {
      counts.predictionPosts += 1;
      return succeededPrediction();
    }
    if (url === OUTPUT_URL) {
      counts.outputGets += 1;
      return handlers.output(init);
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  return {
    fetchImpl,
    get predictionPosts() {
      return counts.predictionPosts;
    },
    get outputGets() {
      return counts.outputGets;
    },
  };
}

async function withFetch<T>(fetchImpl: typeof fetch, run: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("thumbnail Generate requests 2k medium 16:9, not 1k to fit an internal cap", () => {
  assert.equal(THUMB_RESOLUTION, "2k");
  assert.equal(THUMB_QUALITY, "medium");
  assert.equal(THUMB_ASPECT_RATIO, "16:9");
});

test("parseReplicateModel splits owner/name for official models", () => {
  assert.deepEqual(parseReplicateModel("xai/grok-imagine-image-2"), {
    owner: "xai",
    name: "grok-imagine-image-2",
  });
  assert.throws(() => parseReplicateModel("not-a-slug"), ImageRenderError);
});

test("sniffContentType prefers PNG magic over a mismatched jpeg header", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(sniffContentType(png, "image/jpeg"), "image/png");
});

test("extractOutputUrl accepts a URI string or a wrapped url", () => {
  assert.equal(
    extractOutputUrl("https://replicate.delivery/pbxt/example.png"),
    "https://replicate.delivery/pbxt/example.png",
  );
  assert.equal(
    extractOutputUrl(["https://replicate.delivery/pbxt/example.png"]),
    "https://replicate.delivery/pbxt/example.png",
  );
  assert.equal(
    extractOutputUrl({ url: "https://replicate.delivery/pbxt/example.png" }),
    "https://replicate.delivery/pbxt/example.png",
  );
  assert.equal(extractOutputUrl("not-a-url"), null);
});

test("error sanitization redacts tokens and never names OpenAI", () => {
  const raw =
    'Authorization: Bearer r8_secretTokenValue openai.com/v1/images {"error":"nope"}';
  const sanitized = sanitizeProviderDetail(raw);
  assert.equal(sanitized.includes("r8_secretTokenValue"), false);
  assert.match(sanitized, /\[redacted\]/);
  assert.equal(userFacingImageError(new Error(raw)).toLowerCase().includes("openai"), false);
  assert.equal(userFacingImageError(null, 429), "Image generation is busy. Try Generate again.");
  assert.equal(redactSecrets("Bearer r8_abc sk-xyz").includes("r8_abc"), false);
});

test("generateReplicateImageBytes downloads output URI without sending the token", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("/models/xai/grok-imagine-image-2/predictions") && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.input.aspect_ratio, "16:9");
      assert.equal(body.input.resolution, "2k");
      assert.equal(body.input.quality, "medium");
      return new Response(
        JSON.stringify({
          id: "pred_1",
          status: "succeeded",
          output: "https://replicate.delivery/pbxt/example.png",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url === "https://replicate.delivery/pbxt/example.png") {
      assert.equal(init?.headers ? new Headers(init.headers).get("authorization") : null, null);
      return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  try {
    const { generateReplicateImageBytes } = await import("./replicate.ts");
    const result = await generateReplicateImageBytes({
      prompt: "Graphic-only 16:9 YouTube thumbnail.",
      model: "xai/grok-imagine-image-2",
      token: "r8_test_token",
    });
    assert.equal(result.contentType, "image/png");
    assert.equal(result.bytes[0], 0x89);
    assert.equal(urls.some((url) => url.includes("api.openai.com")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("output download fails once with 503 then succeeds without retrying the provider", async () => {
  let outputCalls = 0;
  const mock = mockReplicateFetch({
    output: () => {
      outputCalls += 1;
      if (outputCalls === 1) return new Response("gone", { status: 503 });
      return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
    },
  });
  const result = await withFetch(mock.fetchImpl, () =>
    generateReplicateImageBytes({
      prompt: "Graphic-only 16:9 YouTube thumbnail.",
      model: "xai/grok-imagine-image-2",
      token: "r8_test_token",
    }),
  );
  assert.equal(result.contentType, "image/png");
  assert.equal(mock.predictionPosts, 1);
  assert.equal(mock.outputGets, 2);
});

test("output download fails twice then succeeds: provider is called exactly once", async () => {
  let outputCalls = 0;
  const mock = mockReplicateFetch({
    output: () => {
      outputCalls += 1;
      if (outputCalls < 3) return new Response("gone", { status: 503 });
      return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
    },
  });
  const result = await withFetch(mock.fetchImpl, () =>
    generateReplicateImageBytes({
      prompt: "Graphic-only 16:9 YouTube thumbnail.",
      model: "xai/grok-imagine-image-2",
      token: "r8_test_token",
    }),
  );
  assert.equal(result.bytes[0], 0x89);
  assert.equal(mock.predictionPosts, 1);
  assert.equal(mock.outputGets, 3);
});

test("output download fails three times as billed ImageRenderError", async () => {
  const mock = mockReplicateFetch({
    output: () => new Response("gone", { status: 503 }),
  });
  await withFetch(mock.fetchImpl, async () => {
    await assert.rejects(
      () =>
        generateReplicateImageBytes({
          prompt: "Graphic-only 16:9 YouTube thumbnail.",
          model: "xai/grok-imagine-image-2",
          token: "r8_test_token",
        }),
      (error: unknown) => {
        assert.ok(error instanceof ImageRenderError);
        assert.equal(error.providerBilled, true);
        assert.match(error.message, /output fetch HTTP 503/);
        return true;
      },
    );
  });
  assert.equal(mock.predictionPosts, 1);
  assert.equal(mock.outputGets, 3);
});

test("output download 404 is not retried", async () => {
  const mock = mockReplicateFetch({
    output: () => new Response("missing", { status: 404 }),
  });
  await withFetch(mock.fetchImpl, async () => {
    await assert.rejects(
      () =>
        generateReplicateImageBytes({
          prompt: "Graphic-only 16:9 YouTube thumbnail.",
          model: "xai/grok-imagine-image-2",
          token: "r8_test_token",
        }),
      ImageRenderError,
    );
  });
  assert.equal(mock.predictionPosts, 1);
  assert.equal(mock.outputGets, 1);
});

test("output download fetch uses a timeout signal and timeouts stay billed ImageRenderError", async () => {
  const mock = mockReplicateFetch({
    output: (init) => {
      assert.ok(init?.signal instanceof AbortSignal);
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    },
  });
  await withFetch(mock.fetchImpl, async () => {
    await assert.rejects(
      () =>
        generateReplicateImageBytes({
          prompt: "Graphic-only 16:9 YouTube thumbnail.",
          model: "xai/grok-imagine-image-2",
          token: "r8_test_token",
        }),
      (error: unknown) => {
        assert.ok(error instanceof ImageRenderError);
        assert.equal(error.providerBilled, true);
        return true;
      },
    );
  });
  assert.equal(mock.predictionPosts, 1);
  assert.equal(mock.outputGets, 3);
});
