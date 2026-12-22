import assert from "node:assert/strict";
import test, { after } from "node:test";
import { listReportingReports } from "@/lib/youtube/client";

const originalFetch = globalThis.fetch;

after(() => {
  globalThis.fetch = originalFetch;
});

test("listReportingReports keeps only the newest regenerated report per day", async () => {
  globalThis.fetch = (async () =>
    Response.json({
      reports: [
        {
          id: "day1-original",
          startTime: "2026-09-01T07:00:00Z",
          endTime: "2026-09-02T07:00:00Z",
          createTime: "2026-09-03T10:00:00Z",
          downloadUrl: "https://example.test/day1-original",
        },
        {
          id: "day1-backfill",
          startTime: "2026-09-01T07:00:00Z",
          endTime: "2026-09-02T07:00:00Z",
          createTime: "2026-09-20T10:00:00Z",
          downloadUrl: "https://example.test/day1-backfill",
        },
        {
          id: "day2",
          startTime: "2026-09-02T07:00:00Z",
          endTime: "2026-09-03T07:00:00Z",
          createTime: "2026-09-04T10:00:00Z",
          downloadUrl: "https://example.test/day2",
        },
      ],
    })) as typeof fetch;

  const reports = await listReportingReports("token", "job-1");
  const ids = reports.map((report) => report.id);
  assert.ok(ids.includes("day1-backfill"));
  assert.ok(!ids.includes("day1-original"), "superseded report must not be re-imported over the backfill");
  assert.ok(ids.includes("day2"));
});
