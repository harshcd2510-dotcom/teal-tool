import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { generateImagesApiBytes, imagesApiKey } from "./images-api.ts";
import { ImageRenderError, setRendererRetrySleep } from "./replicate.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const saved = { openai: process.env.OPENAI_API_KEY };

beforeEach(() => {
  setRendererRetrySleep(async () => {});
  process.env.OPENAI_API_KEY = "sk-test-openai";
});
afterEach(() => {
  setRendererRetrySleep(null);
  if (saved.openai === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = saved.openai;
});

type Call = { url: string; init: RequestInit };
function fakeFetch(responses: Array<() => Response>, calls: Call[]): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return next();
  }) as typeof fetch;
}

const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

test("OpenAI request: model, quality, 16:9 size, bearer key; b64 image comes back as bytes", async () => {
  const calls: Call[] = [];
  const out = await generateImagesApiBytes(
    { provider: "openai", model: "gpt-image-2.5-flare", prompt: "A bold graphic", size: "2048x1152", quality: "high" },
    fakeFetch([ok({ data: [{ b64_json: PNG.toString("base64") }] })], calls),
  );
  assert.equal(out.contentType, "image/png");
  assert.deepEqual(out.bytes, PNG);
  assert.equal(calls[0]!.url, "https://api.openai.com/v1/images/generations");
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer sk-test-openai");
  const body = JSON.parse(String(calls[0]!.init.body));
  assert.deepEqual(body, {
    model: "gpt-image-2.5-flare",
    prompt: "A bold graphic",
    n: 1,
    size: "2048x1152",
    quality: "high",
    output_format: "png",
  });
});

test("a URL response is downloaded; a failed download counts as billed", async () => {
  const calls: Call[] = [];
  const out = await generateImagesApiBytes(
    { provider: "openai", model: "gpt-image-2.5-flare", prompt: "P" },
    fakeFetch([ok({ data: [{ url: "https://cdn.example/img.png" }] }), () => new Response(PNG, { status: 200 })], calls),
  );
  assert.deepEqual(out.bytes, PNG);
  await assert.rejects(
    generateImagesApiBytes(
      { provider: "openai", model: "gpt-image-2.5-flare", prompt: "P" },
      fakeFetch(
        [ok({ data: [{ url: "https://cdn.example/img.png" }] }), ...Array.from({ length: 3 }, () => () => new Response("", { status: 500 }))],
        [],
      ),
    ),
    (error: unknown) => error instanceof ImageRenderError && error.providerBilled,
  );
});

test("HTTP errors are not billed and never leak the key", async () => {
  await assert.rejects(
    generateImagesApiBytes(
      { provider: "openai", model: "gpt-image-2.5-flare", prompt: "P" },
      fakeFetch([() => new Response("bad key sk-test-openai", { status: 401 })], []),
    ),
    (error: unknown) =>
      error instanceof ImageRenderError && !error.providerBilled && !error.message.includes("sk-test-openai"),
  );
  await assert.rejects(
    generateImagesApiBytes(
      { provider: "openai", model: "gpt-image-2.5-flare", prompt: "P" },
      fakeFetch([() => new Response("{}", { status: 429 })], []),
    ),
    (error: unknown) => error instanceof ImageRenderError && error.userMessage.includes("busy"),
  );
});

test("an OK response without an image counts as billed", async () => {
  await assert.rejects(
    generateImagesApiBytes({ provider: "openai", model: "m", prompt: "P" }, fakeFetch([ok({ data: [] })], [])),
    (error: unknown) => error instanceof ImageRenderError && error.providerBilled,
  );
});

test("a missing key refuses before any request", async () => {
  process.env.OPENAI_API_KEY = " ";
  assert.equal(imagesApiKey("openai"), undefined);
  const calls: Call[] = [];
  await assert.rejects(
    generateImagesApiBytes({ provider: "openai", model: "gpt-image-2.5-flare", prompt: "P" }, fakeFetch([], calls)),
    ImageRenderError,
  );
  assert.equal(calls.length, 0);
});

test("a billed download is retried on 5xx and gets a timeout; the provider is called once", async () => {
  const calls: Call[] = [];
  const out = await generateImagesApiBytes(
    { provider: "openai", model: "gpt-image-2.5-flare", prompt: "P" },
    fakeFetch(
      [ok({ data: [{ url: "https://cdn.example/img.png" }] }), () => new Response("", { status: 503 }), () => new Response(PNG, { status: 200 })],
      calls,
    ),
  );
  assert.deepEqual(out.bytes, PNG);
  assert.equal(calls.filter((c) => c.url.endsWith("/images/generations")).length, 1);
  assert.equal(calls.filter((c) => c.url === "https://cdn.example/img.png").length, 2);
  assert.ok(calls[1]!.init.signal instanceof AbortSignal);
});

test("a 404 on the billed download is not retried", async () => {
  const calls: Call[] = [];
  await assert.rejects(
    generateImagesApiBytes(
      { provider: "openai", model: "gpt-image-2.5-flare", prompt: "P" },
      fakeFetch([ok({ data: [{ url: "https://cdn.example/img.png" }] }), () => new Response("", { status: 404 })], calls),
    ),
    (error: unknown) => error instanceof ImageRenderError && error.providerBilled,
  );
  assert.equal(calls.length, 2);
});
