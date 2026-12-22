import { basename } from "node:path";

/** Strip path segments and unsafe chars from a user-supplied filename for object keys. */
export function safeStorageFilename(rawName: string, fallback = "file"): string {
  const trimmed = rawName.trim();
  const base = basename(trimmed.replace(/\\/g, "/"));
  let safe = base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 80);
  if (!safe || safe === "." || safe === "..") {
    safe = fallback.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "file";
  }
  return safe;
}
