import sharp from "sharp";
import { PACKAGE_THUMB_MAX_BYTES, packageThumbTooLargeMessage } from "./package-thumb-view.ts";

/** High-quality JPEG for graphic 16:9 thumbs. 4:4:4 keeps text edges. Never a 1k downscale. */
export const PACKAGE_THUMB_JPEG_QUALITY = 90;

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

export class PackageThumbOptimizeError extends Error {
  readonly userMessage: string;

  constructor(userMessage: string, detail?: string) {
    super(detail || userMessage);
    this.name = "PackageThumbOptimizeError";
    this.userMessage = userMessage;
  }
}

export type PackageThumbBytes = {
  bytes: Buffer;
  contentType: string;
};

function normalizedType(contentType: string): string {
  return contentType.split(";")[0]?.trim().toLowerCase() ?? "";
}

function isAllowedType(type: string): type is "image/jpeg" | "image/png" | "image/webp" {
  return type === "image/jpeg" || type === "image/png" || type === "image/webp";
}

/**
 * Keep YouTube-useful pixels. If a PNG is larger than a high-quality JPEG of the
 * same canvas, store JPEG. Never resize down to 1k to hit an internal cap.
 */
export async function optimizePackageThumbBytes(input: PackageThumbBytes): Promise<PackageThumbBytes> {
  if (!input.bytes.length) {
    throw new PackageThumbOptimizeError("Use a valid JPEG, PNG, or WebP.", "empty image bytes");
  }

  const originalType = normalizedType(input.contentType);
  if (
    (originalType === "image/jpeg" || originalType === "image/webp") &&
    input.bytes.length <= PACKAGE_THUMB_MAX_BYTES
  ) {
    return { bytes: input.bytes, contentType: originalType };
  }

  let width = 0;
  let height = 0;
  try {
    const meta = await sharp(input.bytes, { failOn: "none" }).metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
  } catch (error) {
    throw new PackageThumbOptimizeError(
      "Use a valid JPEG, PNG, or WebP.",
      error instanceof Error ? error.message : "decode failed",
    );
  }
  if (width < 1 || height < 1) {
    throw new PackageThumbOptimizeError("Use a valid JPEG, PNG, or WebP.", "missing image dimensions");
  }

  if (input.bytes.length <= PACKAGE_THUMB_MAX_BYTES && originalType === "image/png") {
    const jpeg = await encodeJpegSamePixels(input.bytes, width, height);
    if (jpeg.bytes.length < input.bytes.length && jpeg.bytes.length <= PACKAGE_THUMB_MAX_BYTES) {
      return jpeg;
    }
    return { bytes: input.bytes, contentType: "image/png" };
  }

  if (input.bytes.length <= PACKAGE_THUMB_MAX_BYTES && isAllowedType(originalType)) {
    return { bytes: input.bytes, contentType: originalType };
  }

  const jpeg = await encodeJpegSamePixels(input.bytes, width, height);
  if (jpeg.bytes.length <= PACKAGE_THUMB_MAX_BYTES) return jpeg;

  throw new PackageThumbOptimizeError(
    packageThumbTooLargeMessage(),
    `still ${jpeg.bytes.length} bytes after JPEG encode`,
  );
}

async function encodeJpegSamePixels(
  bytes: Buffer,
  width: number,
  height: number,
): Promise<PackageThumbBytes> {
  let encoded: Buffer;
  try {
    encoded = await sharp(bytes, { failOn: "none" })
      .rotate()
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({
        quality: PACKAGE_THUMB_JPEG_QUALITY,
        mozjpeg: true,
        chromaSubsampling: "4:4:4",
      })
      .toBuffer();
  } catch (error) {
    throw new PackageThumbOptimizeError(
      "Use a valid JPEG, PNG, or WebP.",
      error instanceof Error ? error.message : "jpeg encode failed",
    );
  }

  const outMeta = await sharp(encoded).metadata();
  const outWidth = outMeta.width ?? 0;
  const outHeight = outMeta.height ?? 0;
  if (outWidth * outHeight < width * height) {
    throw new PackageThumbOptimizeError(
      "Thumbnail encode failed.",
      `refused shrink ${width}x${height} → ${outWidth}x${outHeight}`,
    );
  }
  if (encoded.length < 3 || !encoded.subarray(0, 3).equals(JPEG_MAGIC)) {
    throw new PackageThumbOptimizeError("Thumbnail encode failed.", "jpeg magic missing");
  }
  return { bytes: encoded, contentType: "image/jpeg" };
}
