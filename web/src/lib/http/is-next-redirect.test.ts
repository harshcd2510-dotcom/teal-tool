import assert from "node:assert/strict";
import test from "node:test";
import { isNextRedirect } from "./is-next-redirect.ts";

test("isNextRedirect matches Next.js redirect digest errors", () => {
  assert.equal(isNextRedirect({ digest: "NEXT_REDIRECT;replace;/videos/1;303;" }), true);
  assert.equal(isNextRedirect({ digest: "NEXT_NOT_FOUND" }), false);
  assert.equal(isNextRedirect(new Error("boom")), false);
  assert.equal(isNextRedirect(null), false);
});
