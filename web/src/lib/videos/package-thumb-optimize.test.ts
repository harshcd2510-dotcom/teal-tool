import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { PACKAGE_THUMB_MAX_BYTES } from "./package-thumb-view.ts";
import { optimizePackageThumbBytes } from "./package-thumb-optimize.ts";

const GROK_2K_WIDTH = 2816;
const GROK_2K_HEIGHT = 1584;
const ONE_K_LONG_EDGE = 1024;

async function noisyPng(width: number, height: number): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < pixels.length; i += 3) {
    pixels[i] = (i * 13) % 256;
    pixels[i + 1] = (i * 29) % 256;
    pixels[i + 2] = (i * 47) % 256;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
}

test("PNG 2k canvas becomes JPEG under YouTube max and is never shrunk to 1k", async () => {
  const png = await noisyPng(GROK_2K_WIDTH, GROK_2K_HEIGHT);
  assert.ok(png.length > 5 * 1024 * 1024, "fixture should exceed the old 5 MB slot");

  const result = await optimizePackageThumbBytes({ bytes: png, contentType: "image/png" });
  assert.equal(result.contentType, "image/jpeg");
  assert.equal(result.bytes[0], 0xff);
  assert.equal(result.bytes[1], 0xd8);
  assert.ok(result.bytes.length < png.length);
  assert.ok(result.bytes.length <= PACKAGE_THUMB_MAX_BYTES);

  const meta = await sharp(result.bytes).metadata();
  assert.equal(meta.width, GROK_2K_WIDTH);
  assert.equal(meta.height, GROK_2K_HEIGHT);
  assert.notEqual(meta.width, ONE_K_LONG_EDGE);
  assert.ok((meta.width ?? 0) > ONE_K_LONG_EDGE);
});

test("JPEG already under the YouTube cap is stored unchanged", async () => {
  const jpeg = await sharp({
    create: { width: 1280, height: 720, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
  const result = await optimizePackageThumbBytes({ bytes: jpeg, contentType: "image/jpeg" });
  assert.equal(result.contentType, "image/jpeg");
  assert.equal(result.bytes.equals(jpeg), true);
});
