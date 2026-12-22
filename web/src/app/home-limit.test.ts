import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const home = readFileSync(fileURLToPath(new URL("./page.tsx", import.meta.url)), "utf8");

test("Home explains a usage-limit redirect with the pool's own message", () => {
  assert.match(home, /deskParam === "limit"/);
  assert.match(home, /produceBlockedMessage\(session\.user\.id\)/);
});
