export function wouldRestoreAskUndo(
  restore: string,
  before: Record<string, unknown>,
  fallbackPackageId?: string,
): boolean {
  if (restore === "research") return Boolean(before.pack);
  if (restore === "edit") return Boolean(before.plan);
  if (restore === "kit") return Boolean(before.kit);
  if (restore === "title") {
    const packageId = String(before.packageId ?? fallbackPackageId ?? "");
    const title = String(before.title ?? "");
    return (Boolean(packageId) && Boolean(title)) || Boolean(before.kit);
  }
  if (restore === "script") return Array.isArray(before.sections);
  if (restore === "pack") {
    return (
      Array.isArray(before.sections) ||
      Array.isArray(before.thumbs) ||
      Array.isArray(before.clips) ||
      Boolean(before.kit) ||
      (Boolean(before.packageId) && Boolean(before.title))
    );
  }
  return false;
}
