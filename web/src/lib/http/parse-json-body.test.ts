import assert from "node:assert/strict";
import test from "node:test";
import { parseJsonBody } from "./parse-json-body.ts";

test("parseJsonBody returns ok false for invalid JSON", async () => {
  const request = new Request("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-json",
  });
  const result = await parseJsonBody(request);
  assert.equal(result.ok, false);
});

test("parseJsonBody returns parsed body for valid JSON", async () => {
  const request = new Request("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topic: "hello" }),
  });
  const result = await parseJsonBody(request);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.body, { topic: "hello" });
  }
});
