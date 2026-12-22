import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { devSpendSnapshot, resetDevSpend } from "@/lib/metering/ledger";
import { renderThumbnail } from "./image.ts";
import { setRendererRetrySleep } from "./replicate.ts";

const ENV_KEYS = [
  "TEAL_IMAGE_GENERATION",
  "TEAL_IMAGE_RENDERER",
  "TEAL_IMAGE_MODEL",
  "REPLICATE_API_TOKEN",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
  "TEAL_LLM_BUDGET_INR",
  "TEAL_LLM_BUDGET_OVERRIDE",
  "TEAL_USD_INR",
] as const;

const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

function saveEnv() {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
}

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

function enableConfiguredGenerate() {
  process.env.TEAL_IMAGE_GENERATION = "1";
  process.env.TEAL_IMAGE_RENDERER = "grok-imagine-2";
  process.env.REPLICATE_API_TOKEN = "r8_test";
  process.env.R2_ACCOUNT_ID = "acct";
  process.env.R2_ACCESS_KEY_ID = "key";
  process.env.R2_SECRET_ACCESS_KEY = "secret";
  process.env.R2_BUCKET = "bucket";
  process.env.TEAL_LLM_BUDGET_INR = "400";
  delete process.env.TEAL_LLM_BUDGET_OVERRIDE;
}

beforeEach(async () => {
  saveEnv();
  enableConfiguredGenerate();
  setRendererRetrySleep(async () => undefined);
  await resetDevSpend();
});

afterEach(async () => {
  setRendererRetrySleep(null);
  await resetDevSpend().catch(() => undefined);
  restoreEnv();
});

test("TH1 configured Generate attempts the live renderer once", async () => {
  const calls: Array<{ prompt: string; model: string }> = [];
  const stored: Array<{ key: string; type: string }> = [];
  const result = await renderThumbnail(
    {
      videoId: "vid-founder",
      packageId: "pkg-a",
      spec: { promise: "Graphic payoff", textOnThumb: "PAYOFF" },
      tier: "standard",
      model: "grok",
    },
    {
      generate: async (_id, { prompt, model }) => {
        calls.push({ prompt, model });
        return { bytes: Buffer.from("fake-png"), contentType: "image/png" };
      },
      optimize: async (input) => input,
      putObject: async (key, _bytes, contentType) => {
        stored.push({ key, type: contentType });
      },
    },
  );

  assert.equal(result.status, "ready");
  if (result.status === "ready") {
    assert.match(result.r2Key, /^thumbs\/vid-founder\/pkg-a\/[0-9a-f-]{36}$/);
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.model, "xai/grok-imagine-image-2");
  assert.match(calls[0]?.prompt ?? "", /graphic-only/i);
  assert.equal(stored.length, 1);
});

test("a render the provider billed still counts as spend when the upload fails", async () => {
  const result = await renderThumbnail(
    { videoId: "vid-founder", packageId: "pkg-a", spec: { promise: "Graphic payoff" }, tier: "standard", model: "grok" },
    {
      generate: async () => ({ bytes: Buffer.from("fake-png"), contentType: "image/png" }),
      optimize: async (input) => input,
      putObject: async () => {
        throw new Error("r2 down");
      },
    },
  );

  assert.equal(result.status, "deferred");
  assert.ok((await devSpendSnapshot()).spentInr > 0);
});

test("a succeeded prediction still counts as spend when the output download fails", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/predictions") && init?.method === "POST") {
      return new Response(
        JSON.stringify({ id: "pred_1", status: "succeeded", output: "https://replicate.delivery/pbxt/out.png" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url === "https://replicate.delivery/pbxt/out.png") {
      return new Response("gone", { status: 500 });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  try {
    const result = await renderThumbnail(
    { videoId: "vid-founder", packageId: "pkg-a", spec: { promise: "Graphic payoff" }, tier: "standard", model: "grok" },
      { optimize: async (input) => input, putObject: async () => undefined },
    );
    assert.equal(result.status, "deferred");
    assert.ok((await devSpendSnapshot()).spentInr > 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("TH6 missing flag does not call the renderer", async () => {
  delete process.env.TEAL_IMAGE_GENERATION;
  let generateCalls = 0;
  const result = await renderThumbnail(
    { videoId: "vid-founder", packageId: "pkg-a", spec: {}, tier: "standard", model: "grok" },
    {
      generate: async () => {
        generateCalls += 1;
        return { bytes: Buffer.from("fake-png"), contentType: "image/png" };
      },
    },
  );
  assert.equal(result.status, "deferred");
  assert.equal(generateCalls, 0);
});

test("an unbilled provider failure leaves the pool free for a retry", async () => {
  const failed = await renderThumbnail(
    { videoId: "vid-founder", packageId: "pkg-a", spec: { promise: "Graphic payoff" }, tier: "standard", model: "grok" },
    {
      generate: async () => {
        throw new Error("provider rejected the request");
      },
    },
  );
  assert.equal(failed.status, "deferred");

  let generateCalls = 0;
  const retry = await renderThumbnail(
    { videoId: "vid-founder", packageId: "pkg-a", spec: { promise: "Graphic payoff" }, tier: "standard", model: "grok" },
    {
      generate: async () => {
        generateCalls += 1;
        return { bytes: Buffer.from("fake-png"), contentType: "image/png" };
      },
      optimize: async (input) => input,
      putObject: async () => undefined,
    },
  );
  assert.equal(retry.status, "ready");
  assert.equal(generateCalls, 1);
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const OUTPUT_URL = "https://replicate.delivery/pbxt/out.png";
const thumbRequest = {
  videoId: "vid-founder",
  packageId: "pkg-a",
  spec: { promise: "Graphic payoff" },
  tier: "standard" as const,
  model: "grok" as const,
};

function captureThumbFailureWarns(): { lines: unknown[][]; restore: () => void } {
  const lines: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    if (args[0] === "[thumb-render-failure]") lines.push(args);
  };
  return {
    lines,
    restore: () => {
      console.warn = original;
    },
  };
}

function parseFailure(line: unknown[]): { model: string; renderer: string; billed: boolean; stage: string; detail: string } {
  assert.equal(line[0], "[thumb-render-failure]");
  const payload = JSON.parse(String(line[1])) as {
    model: string;
    renderer: string;
    billed: boolean;
    stage: string;
    detail: string;
  };
  assert.equal(Object.keys(payload).sort().join(","), "billed,detail,model,renderer,stage");
  return payload;
}

function mockBilledPredictionFetch(output: () => Response): { fetchImpl: typeof fetch; predictionPosts: number; outputGets: number } {
  const counts = { predictionPosts: 0, outputGets: 0 };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/predictions") && init?.method === "POST") {
      counts.predictionPosts += 1;
      return new Response(
        JSON.stringify({ id: "pred_1", status: "succeeded", output: OUTPUT_URL }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url === OUTPUT_URL) {
      counts.outputGets += 1;
      return output();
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

test("download fails once with 503 then succeeds: ready, provider once, download twice", async () => {
  let outputCalls = 0;
  const mock = mockBilledPredictionFetch(() => {
    outputCalls += 1;
    if (outputCalls === 1) return new Response("gone", { status: 503 });
    return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fetchImpl;
  const warns = captureThumbFailureWarns();
  try {
    const result = await renderThumbnail(thumbRequest, {
      optimize: async (input) => input,
      putObject: async () => undefined,
    });
    assert.equal(result.status, "ready");
    assert.equal(mock.predictionPosts, 1);
    assert.equal(mock.outputGets, 2);
    assert.equal(warns.lines.length, 0);
  } finally {
    warns.restore();
    globalThis.fetch = originalFetch;
  }
});

test("download fails three times: billed failure, one free retry, one download warn line each", async () => {
  const mock = mockBilledPredictionFetch(() => new Response("gone", { status: 503 }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fetchImpl;
  const warns = captureThumbFailureWarns();
  try {
    const result = await renderThumbnail(thumbRequest, {
      optimize: async (input) => input,
      putObject: async () => undefined,
    });
    assert.equal(result.status, "deferred");
    // The provider billed, so the same model gets one free retry; its download fails the same way.
    assert.equal(mock.predictionPosts, 2);
    assert.equal(mock.outputGets, 6);
    assert.equal(warns.lines.length, 2);
    const payload = parseFailure(warns.lines[0]!);
    assert.equal(payload.stage, "download");
    assert.equal(payload.billed, true);
    assert.equal(payload.model, "grok");
    assert.equal(JSON.stringify(payload).includes("https://"), false);
    assert.ok((await devSpendSnapshot()).spentInr > 0);
  } finally {
    warns.restore();
    globalThis.fetch = originalFetch;
  }
});

test("download returns 404: no download retry; the free retry makes one more render", async () => {
  const mock = mockBilledPredictionFetch(() => new Response("missing", { status: 404 }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fetchImpl;
  const warns = captureThumbFailureWarns();
  try {
    const result = await renderThumbnail(thumbRequest, {
      optimize: async (input) => input,
      putObject: async () => undefined,
    });
    assert.equal(result.status, "deferred");
    assert.equal(mock.predictionPosts, 2);
    assert.equal(mock.outputGets, 2);
    assert.equal(warns.lines.length, 2);
    assert.equal(parseFailure(warns.lines[0]!).stage, "download");
  } finally {
    warns.restore();
    globalThis.fetch = originalFetch;
  }
});

test("upload throws once then succeeds → ready", async () => {
  let uploads = 0;
  const warns = captureThumbFailureWarns();
  try {
    const result = await renderThumbnail(thumbRequest, {
      generate: async () => ({ bytes: Buffer.from("fake-png"), contentType: "image/png" }),
      optimize: async (input) => input,
      putObject: async () => {
        uploads += 1;
        if (uploads === 1) throw new Error("r2 hiccup");
      },
    });
    assert.equal(result.status, "ready");
    assert.equal(uploads, 2);
    assert.equal(warns.lines.length, 0);
  } finally {
    warns.restore();
  }
});

test("upload throws three times: billed failure, one free retry, one upload warn line each", async () => {
  let uploads = 0;
  const warns = captureThumbFailureWarns();
  try {
    const result = await renderThumbnail(thumbRequest, {
      generate: async () => ({ bytes: Buffer.from("fake-png"), contentType: "image/png" }),
      optimize: async (input) => input,
      putObject: async () => {
        uploads += 1;
        throw new Error("r2 down");
      },
    });
    assert.equal(result.status, "deferred");
    assert.equal(uploads, 6);
    assert.equal(warns.lines.length, 2);
    const payload = parseFailure(warns.lines[0]!);
    assert.equal(payload.stage, "upload");
    assert.equal(payload.billed, true);
    assert.equal(payload.model, "grok");
    assert.ok((await devSpendSnapshot()).spentInr > 0);
  } finally {
    warns.restore();
  }
});

