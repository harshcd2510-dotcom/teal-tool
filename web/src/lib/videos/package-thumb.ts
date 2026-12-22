import { presignGet, r2Configured } from "@/lib/r2";
export {
  PACKAGE_THUMB_MAX_BYTES,
  PACKAGE_THUMB_MAX_MB,
  PACKAGE_THUMB_UPLOAD_BODY_LIMIT,
  packageThumbContentType,
  packageThumbEmptyCopy,
  packageThumbR2Key,
  packageThumbTooLargeMessage,
  packageThumbView,
  type PackageThumbView,
} from "./package-thumb-view";

export async function presignPackageThumbUrls(
  packages: Array<{ id: string; thumbR2Key: string | null }>,
): Promise<Record<string, string | null>> {
  const storageReady = r2Configured();
  const entries = await Promise.all(
    packages.map(async (pkg) => {
      if (!storageReady || !pkg.thumbR2Key) return [pkg.id, null] as const;
      try {
        return [pkg.id, await presignGet(pkg.thumbR2Key)] as const;
      } catch {
        return [pkg.id, null] as const;
      }
    }),
  );
  return Object.fromEntries(entries);
}
