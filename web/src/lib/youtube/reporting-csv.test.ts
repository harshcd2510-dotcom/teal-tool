import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import test from "node:test";
import { parseReportingCsvBytes } from "./reporting-csv.ts";

test("parseReportingCsvBytes gunzips gzip payloads", () => {
  const csv = "video_id,views\nabc,100\n";
  assert.equal(parseReportingCsvBytes(gzipSync(csv)), csv);
});

test("parseReportingCsvBytes strips UTF-8 BOM from plain CSV", () => {
  const bomCsv = `\uFEFFvideo_id,views\nabc,100\n`;
  assert.equal(parseReportingCsvBytes(Buffer.from(bomCsv, "utf8")), "video_id,views\nabc,100\n");
});

test("parseReportingCsvBytes returns empty string for zero-byte downloads", () => {
  assert.equal(parseReportingCsvBytes(Buffer.alloc(0)), "");
});

test("parseReportingCsvBytes leaves plain CSV unchanged", () => {
  const csv = "video_id,views\nabc,100\n";
  assert.equal(parseReportingCsvBytes(Buffer.from(csv, "utf8")), csv);
});
