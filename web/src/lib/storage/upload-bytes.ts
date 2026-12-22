import sharp from "sharp";

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function sniffImageContentType(bytes: Buffer): string | null {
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
  return null;
}

export function sniffPdfContentType(bytes: Buffer): boolean {
  return bytes.length >= 5 && bytes.subarray(0, 5).toString("ascii") === "%PDF-";
}

export class UploadBytesError extends Error {
  readonly userMessage: string;

  constructor(userMessage: string, detail?: string) {
    super(detail || userMessage);
    this.name = "UploadBytesError";
    this.userMessage = userMessage;
  }
}

/** Verify image bytes decode and match an allowed raster type. Returns sniffed content type. */
export async function verifyImageUploadBytes(bytes: Buffer): Promise<{ contentType: string }> {
  const sniffed = sniffImageContentType(bytes);
  if (!sniffed || !ALLOWED_IMAGE_TYPES.has(sniffed)) {
    throw new UploadBytesError("Use JPEG, PNG, or WebP.");
  }
  try {
    const meta = await sharp(bytes, { failOn: "none" }).metadata();
    if ((meta.width ?? 0) < 1 || (meta.height ?? 0) < 1) {
      throw new UploadBytesError("Use a valid JPEG, PNG, or WebP.");
    }
  } catch (error) {
    if (error instanceof UploadBytesError) throw error;
    throw new UploadBytesError("Use a valid JPEG, PNG, or WebP.");
  }
  return { contentType: sniffed };
}

export function verifyPdfUploadBytes(bytes: Buffer): void {
  if (!sniffPdfContentType(bytes)) {
    throw new UploadBytesError("Use a valid PDF file.");
  }
}
