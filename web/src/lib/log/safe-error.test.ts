import assert from "node:assert/strict";
import test from "node:test";
import { safeErrorDetail } from "./safe-error.ts";

class FakeYoutubeApiError extends Error {
  status: number;
  body: string;

  constructor(message: string, status: number, body: string) {
    super(message);
    this.name = "YoutubeApiError";
    this.status = status;
    this.body = body;
  }
}

test("safeErrorDetail omits OAuth/API response bodies", () => {
  const error = new FakeYoutubeApiError(
    "Token refresh failed",
    401,
    '{"error":"invalid_grant","access_token":"secret"}',
  );
  const detail = safeErrorDetail(error);
  assert.equal(detail.includes("invalid_grant"), false);
  assert.equal(detail.includes("secret"), false);
  assert.match(detail, /Token refresh failed \(status 401\)/);
});

test("safeErrorDetail returns message for generic errors", () => {
  assert.equal(safeErrorDetail(new Error("boom")), "boom");
  assert.equal(safeErrorDetail("nope"), "unknown error");
});
