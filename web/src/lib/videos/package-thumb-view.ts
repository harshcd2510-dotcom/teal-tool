/** YouTube Studio / desktop custom thumbnail max. Identity and desk context stay at 5 MB. */
export const PACKAGE_THUMB_MAX_MB = 50;
export const PACKAGE_THUMB_MAX_BYTES = PACKAGE_THUMB_MAX_MB * 1024 * 1024;
/** Multipart headroom over the 50 MB file cap for Server Actions / proxy. */
export const PACKAGE_THUMB_UPLOAD_BODY_LIMIT = "52mb";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function packageThumbTooLargeMessage() {
  return `Image must be ${PACKAGE_THUMB_MAX_MB} MB or smaller.`;
}

export type PackageThumbView =
  | { kind: "image"; url: string }
  | { kind: "empty"; label: string; hint: string };

/**
 * A fresh key per render or upload: concurrent writers (Produce's automatic render, Generate, Upload)
 * never overwrite each other's bytes; only the one the database row points at is shown.
 */
export function packageThumbR2Key(videoId: string, packageId: string, version: string = crypto.randomUUID()) {
  return `thumbs/${videoId}/${packageId}/${version}`;
}

export function packageThumbContentType(file: File): string | null {
  const type = file.type.toLowerCase();
  if (ALLOWED_TYPES.has(type)) return type;
  const name = file.name.toLowerCase();
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return null;
}

export function packageThumbEmptyCopy(
  identityReady: boolean,
): Extract<PackageThumbView, { kind: "empty" }> {
  if (identityReady) {
    return {
      kind: "empty",
      label: "Face-ready",
      hint: "Generate a graphic-only thumbnail or upload your artwork. Appearance references are ready.",
    };
  }
  return {
    kind: "empty",
    label: "Graphic-only",
    hint: "Generate graphic-only artwork or upload your own image. Appearance references are optional.",
  };
}

export function packageThumbView(input: {
  thumbUrl: string | null;
  thumbR2Key: string | null;
  identityReady: boolean;
}): PackageThumbView {
  if (input.thumbUrl) return { kind: "image", url: input.thumbUrl };
  if (input.thumbR2Key) {
    return {
      kind: "empty",
      label: "Preview unavailable",
      hint: "A thumbnail file is stored, but this slot cannot load it.",
    };
  }
  return packageThumbEmptyCopy(input.identityReady);
}
