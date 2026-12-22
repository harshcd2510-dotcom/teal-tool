import assert from "node:assert/strict";
import test from "node:test";
import { checkHealth } from "./health.ts";

test("healthy when the database answers", async () => {
  const result = await checkHealth(async () => undefined);
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.db, "ok");
});

test("503 with no error detail when the database is down", async () => {
  const result = await checkHealth(async () => {
    throw new Error("password authentication failed for user secret-user");
  });
  assert.equal(result.status, 503);
  assert.equal(result.body.ok, false);
  assert.equal(result.body.db, "down");
  assert.ok(!JSON.stringify(result.body).includes("secret-user"));
});

test("503 when the ping hangs past the timeout", async () => {
  const result = await checkHealth(() => new Promise(() => undefined), 50);
  assert.equal(result.status, 503);
  assert.equal(result.body.db, "down");
});
