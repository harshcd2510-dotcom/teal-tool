import assert from "node:assert/strict";
import test from "node:test";
import { securityHeaders } from "../../next.config.ts";

test("security headers cover sniffing, framing, referrer and device access", () => {
  const keys = securityHeaders(false).map((h) => h.key);
  for (const key of ["X-Content-Type-Options", "Referrer-Policy", "X-Frame-Options", "Content-Security-Policy", "Permissions-Policy"]) {
    assert.ok(keys.includes(key), key);
  }
  assert.ok(!keys.includes("Strict-Transport-Security"));
});

test("HSTS only in production, and Film keeps camera + microphone", () => {
  const prod = securityHeaders(true);
  assert.ok(prod.some((h) => h.key === "Strict-Transport-Security"));
  const permissions = prod.find((h) => h.key === "Permissions-Policy")!.value;
  assert.match(permissions, /camera=\(self\)/);
  assert.match(permissions, /microphone=\(self\)/);
});
