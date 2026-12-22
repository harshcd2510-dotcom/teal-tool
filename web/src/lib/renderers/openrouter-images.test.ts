import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import {
  extractOpenRouterImage,
  extractOpenRouterImagesData,
  generateOpenRouterImageBytes,
  generateOpenRouterImagesApiBytes,
  openRouterImageBody,
  openRouterImagesBody,
} from "./openrouter-images.ts";
import { ImageRenderError, predictionInput, setRendererRetrySleep } from "./replicate.ts";
import { buildFaceThumbnailPrompt, buildThumbnailPrompt, imageModelAvailable } from "./image-support.ts";
import { bestCandidates, bestCredits, faceChain, IMAGE_MODELS } from "./image-models.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 9, 9]);
const KEYS = ["OPENROUTER_API_KEY", "OPENAI_API_KEY", "TEAL_OPENROUTER_PRIVACY"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  setRendererRetrySleep(async () => {});
  for (const key of KEYS) saved[key] = process.env[key];
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  delete process.env.OPENAI_API_KEY;
  delete process.env.TEAL_OPENROUTER_PRIVACY;
});
afterEach(() => {
  setRendererRetrySleep(null);
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const ok = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });

test("OR1 body: photos as data URLs before the prompt, image output, 16:9, privacy preference", () => {
  const body = openRouterImageBody({
    model: "google/gemini-2.5-flash-image",
    prompt: "Make a thumbnail",
    references: [{ bytes: JPEG, contentType: "image/jpeg" }],
  });
  assert.deepEqual(body.modalities, ["image", "text"]);
  assert.deepEqual(body.image_config, { aspect_ratio: "16:9" });
  assert.deepEqual(body.provider, { data_collection: "deny", zdr: true });
  const content = (body.messages as Array<{ content: Array<Record<string, unknown>> }>)[0]!.content;
  assert.equal(content[0]!.type, "image_url");
  assert.match(String((content[0]!.image_url as { url: string }).url), /^data:image\/jpeg;base64,/);
  assert.deepEqual(content.at(-1), { type: "text", text: "Make a thumbnail" });
});

test("OR2 reply: data URL image becomes bytes; OpenRouter's billed cost comes back", async () => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(String(url));
    return ok({
      choices: [{ message: { images: [{ type: "image_url", image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } }] } }],
      usage: { cost: 0.039 },
    })();
  }) as unknown as typeof fetch;
  const out = await generateOpenRouterImageBytes({ model: "m", prompt: "p" }, fetchImpl);
  assert.deepEqual(out.bytes, PNG);
  assert.equal(out.contentType, "image/png");
  assert.equal(out.usd, 0.039);
  assert.deepEqual(calls, ["https://openrouter.ai/api/v1/chat/completions"]);
});

test("OR3 a reply with no image is a billed failure; a 401 is an unbilled config error", async () => {
  const noImage = (async () => ok({ choices: [{ message: { content: "I can't do that" } }] })()) as unknown as typeof fetch;
  await assert.rejects(generateOpenRouterImageBytes({ model: "m", prompt: "p" }, noImage), (error: unknown) => {
    assert.ok(error instanceof ImageRenderError);
    assert.equal(error.providerBilled, true);
    return true;
  });
  const unauthorized = (async () => new Response("bad key", { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(generateOpenRouterImageBytes({ model: "m", prompt: "p" }, unauthorized), (error: unknown) => {
    assert.ok(error instanceof ImageRenderError);
    assert.equal(error.providerBilled, false);
    return true;
  });
  delete process.env.OPENROUTER_API_KEY;
  await assert.rejects(generateOpenRouterImageBytes({ model: "m", prompt: "p" }, unauthorized), /missing OPENROUTER_API_KEY/);
});

test("OR4 image parts in content or as plain strings are read too", () => {
  assert.equal(extractOpenRouterImage({ choices: [{ message: { content: [{ type: "image_url", image_url: { url: "https://x/y.png" } }] } }] }), "https://x/y.png");
  assert.equal(extractOpenRouterImage({ choices: [{ message: { images: [{ image_url: "data:image/png;base64,AA==" }] } }] }), "data:image/png;base64,AA==");
  assert.equal(extractOpenRouterImage({ choices: [] }), null);
});

test("OR5 no OpenAI key: plain Best (Flare) runs through OpenRouter, GPT Image Medium stays off", () => {
  assert.equal(imageModelAvailable("flare-high"), true);
  assert.equal(imageModelAvailable("gpt-medium"), false);
  assert.equal(imageModelAvailable("face"), true);
  assert.equal(imageModelAvailable("best-photo"), false, "Nano Banana Pro runs on Replicate");
  delete process.env.OPENROUTER_API_KEY;
  assert.equal(imageModelAvailable("face"), false);
  assert.equal(imageModelAvailable("flare-high"), false);
});

test("OR9 Flare through OpenRouter drops ZDR for itself only (deny); other routes keep ZDR", () => {
  assert.deepEqual(openRouterImageBody({ model: "openai/gpt-5.4-image-2", prompt: "p", privacy: "deny" }).provider, { data_collection: "deny" });
  assert.deepEqual(openRouterImageBody({ model: "google/gemini-2.5-flash-image", prompt: "p" }).provider, { data_collection: "deny", zdr: true });
  process.env.TEAL_OPENROUTER_PRIVACY = "off";
  assert.equal(openRouterImageBody({ model: "m", prompt: "p", privacy: "deny" }).provider, undefined, "off stays off");
  delete process.env.TEAL_OPENROUTER_PRIVACY;
  assert.equal(IMAGE_MODELS["flare-high"].openrouterPrivacy, "deny");
  assert.equal(IMAGE_MODELS["gpt-medium"].openrouterModel, undefined);
});

test("OR8 capability routing: face Best only on photo models, standard face chain never on a best model", () => {
  assert.deepEqual(bestCandidates(true), ["best-photo"]);
  assert.deepEqual(bestCandidates(false), ["flare-high", "best-photo"]);
  assert.deepEqual(faceChain(), ["face", "face-replicate"]);
  for (const id of [...bestCandidates(true), ...faceChain()]) assert.equal(IMAGE_MODELS[id].faceRefs, true, id);
  assert.equal(bestCredits("flare-high"), 4);
  assert.equal(bestCredits("best-photo"), 9);
});

test("OR6 Replicate face input sends photo URLs as image_input; text-to-image keeps resolution", () => {
  assert.deepEqual(predictionInput({ prompt: "p", imageInputs: ["https://r2/a"] }), {
    prompt: "p",
    image_input: ["https://r2/a"],
    aspect_ratio: "16:9",
    output_format: "png",
  });
  assert.equal(predictionInput({ prompt: "p" }).resolution, "2k");
});

test("OR7 face prompt keeps the likeness rules and face words; graphic prompt still forbids a face", () => {
  const spec = { promise: "Stop blundering", genInstructions: "Use the three-quarter face ref, left third" };
  const face = { refs: [], faceSize: "Small", style: ["Contrast: Punchy"] };
  const prompt = buildFaceThumbnailPrompt(spec, face);
  assert.match(prompt, /three-quarter face ref/);
  assert.match(prompt, /Keep their face exactly/);
  assert.match(prompt, /Face size: small/);
  assert.match(prompt, /- Contrast: Punchy/);
  assert.doesNotMatch(prompt, /no creator likeness/i);
  const graphic = buildThumbnailPrompt(spec);
  assert.doesNotMatch(graphic, /three-quarter face ref/);
  assert.match(graphic, /no creator likeness/i);
});

test("OR10 plain Best uses OpenRouter's Images API with an explicit effort level, 16:9 and a solid background", async () => {
  const body = openRouterImagesBody({ model: "openai/gpt-5.4-image-2", prompt: "p", quality: "high", privacy: "deny" });
  assert.deepEqual(body, {
    model: "openai/gpt-5.4-image-2",
    prompt: "p",
    n: 1,
    quality: "high",
    aspect_ratio: "16:9",
    background: "opaque",
    provider: { data_collection: "deny" },
  });
  assert.equal(IMAGE_MODELS["flare-high"].openrouterQuality, "medium", "founder 2026-10-08: Medium for now");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
  assert.equal(extractOpenRouterImagesData({ data: [{ b64_json: "QQ==", media_type: "image/png" }] }), "data:image/png;base64,QQ==");
  assert.equal(extractOpenRouterImagesData({ data: [] }), null);
  let sentUrl = "";
  const fetchImpl = (async (url: string) => {
    sentUrl = url;
    return new Response(JSON.stringify({ data: [{ b64_json: png.toString("base64"), media_type: "image/png" }], usage: { cost: 0.053 } }));
  }) as unknown as typeof fetch;
  const out = await generateOpenRouterImagesApiBytes({ model: "m", prompt: "p", quality: "medium" }, fetchImpl);
  assert.equal(sentUrl, "https://openrouter.ai/api/v1/images");
  assert.equal(out.usd, 0.053);
  assert.equal(out.contentType, "image/png");
});

test("OR11 the video's promise is context only; the on-image text is textOnThumb alone", () => {
  const prompt = buildThumbnailPrompt({ promise: "Why most chess players stop improving", textOnThumb: "STUCK?" });
  assert.match(prompt, /context only; do not write this on the image\): Why most chess players/);
  assert.match(prompt, /The only text on the image: "STUCK\?", spelled exactly/);
  assert.match(buildThumbnailPrompt({ promise: "p" }), /No text on the image\./);
  const face = buildFaceThumbnailPrompt({ promise: "p", textOnThumb: "IT WORKED" }, { refs: [], faceSize: null, style: [] });
  assert.match(face, /The only text on the image: "IT WORKED"/);
});
