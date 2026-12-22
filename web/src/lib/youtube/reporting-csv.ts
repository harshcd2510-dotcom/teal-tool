import { gunzipSync } from "node:zlib";

/** Decode a YouTube Reporting CSV download (plain or gzip, optional UTF-8 BOM). */
export function parseReportingCsvBytes(buf: Buffer): string {
  if (buf.length === 0) return "";
  const unzipped = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : buf;
  const text = unzipped.toString("utf8");
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
