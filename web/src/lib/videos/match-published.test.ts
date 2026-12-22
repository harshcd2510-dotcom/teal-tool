import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("linkPublishedVideo wraps video update and intervention insert in a transaction", () => {
  const source = readFileSync(join(__dirname, "match-published.ts"), "utf8");
  const fnStart = source.indexOf("export async function linkPublishedVideo");
  assert.ok(fnStart >= 0);
  const fnBody = source.slice(fnStart, fnStart + 1200);
  const txStart = fnBody.indexOf("await db.transaction");
  assert.ok(txStart >= 0);
  const txBlock = fnBody.slice(txStart, fnBody.indexOf("await syncMatchedVideoOutcomes"));
  assert.match(txBlock, /await db\.transaction\(async \(tx\) =>/);
  assert.match(txBlock, /await tx[\s\S]*?\.update\(schema\.videos\)/);
  assert.match(txBlock, /await tx\.insert\(schema\.interventions\)/);
  assert.doesNotMatch(txBlock, /await db\.(update|insert)/);
});
