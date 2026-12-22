import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CLIP_GENERATION_ENABLED } from "@/lib/renderers/clip";
import { accountR2Prefixes } from "./delete.ts";

const SRC = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Prefixes the scanner finds that `accountR2Prefixes` does not delete.
 * Empty today: every write uses identity/ | voice/ | context/ | thumbs/.
 * Clip generation is deferred and writes no object keys (see the b-roll test).
 */
const KNOWN_GAPS: Array<{ prefix: string; why: string }> = [];

const KEY_TEMPLATE = /`([a-z][a-z0-9_-]*)\/\$\{/g;
const PUT_CALL = /\b(?:putObject|putIdentityObject|uploadBytes)\(\s*(?:`([a-z][a-z0-9_-]*)\/|"([a-z][a-z0-9_-]*)\/|'([a-z][a-z0-9_-]*)\/)/g;

function walkNonTestTs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walkNonTestTs(path, out);
      continue;
    }
    if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(path);
  }
  return out;
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

type PrefixHit = { prefix: string; file: string; line: number };

function scanR2Prefixes(): PrefixHit[] {
  const hits: PrefixHit[] = [];
  for (const file of walkNonTestTs(SRC)) {
    const source = readFileSync(file, "utf8");
    const rel = relative(SRC, file).split("\\").join("/");
    KEY_TEMPLATE.lastIndex = 0;
    for (const match of source.matchAll(KEY_TEMPLATE)) {
      hits.push({ prefix: match[1]!, file: rel, line: lineOf(source, match.index) });
    }
    PUT_CALL.lastIndex = 0;
    for (const match of source.matchAll(PUT_CALL)) {
      const prefix = match[1] ?? match[2] ?? match[3];
      if (prefix) hits.push({ prefix, file: rel, line: lineOf(source, match.index) });
    }
  }
  return hits;
}

function coveredPrefixes(): Set<string> {
  return new Set(accountR2Prefixes("user-id", ["video-id"]).map((key) => key.slice(0, key.indexOf("/"))));
}

test("every R2 object-key prefix is covered by accountR2Prefixes, or listed in KNOWN_GAPS", () => {
  const covered = coveredPrefixes();
  assert.deepEqual([...covered].sort(), ["context", "identity", "thumbs", "voice"]);

  const known = new Map(KNOWN_GAPS.map((gap) => [gap.prefix, gap.why]));
  const uncovered: string[] = [];
  const seen = new Set<string>();
  for (const hit of scanR2Prefixes()) {
    seen.add(hit.prefix);
    if (covered.has(hit.prefix) || known.has(hit.prefix)) continue;
    uncovered.push(`${hit.file}:${hit.line} ${hit.prefix}/`);
  }
  assert.equal(uncovered.length, 0, `uncovered R2 prefixes:\n${uncovered.join("\n")}`);

  for (const [prefix, why] of known) {
    assert.ok(why.trim().length > 0, `KNOWN_GAPS ${prefix} needs a reason`);
    assert.ok(seen.has(prefix), `KNOWN_GAPS ${prefix} is gone from source; drop it`);
    assert.equal(covered.has(prefix), false, `KNOWN_GAPS ${prefix} is now covered by accountR2Prefixes; drop it`);
  }
});

test("generated b-roll clips write no R2 bytes while clip generation is deferred", () => {
  assert.equal(CLIP_GENERATION_ENABLED, false);
  const clipSrc = readFileSync(join(SRC, "lib/renderers/clip.ts"), "utf8");
  assert.doesNotMatch(clipSrc, /\bputObject\s*\(/);
  assert.doesNotMatch(clipSrc, /`clips\//);

  const actions = readFileSync(join(SRC, "app/videos/actions.ts"), "utf8");
  const generateStart = actions.indexOf("async function generateBrollMomentImpl");
  const generateEnd = actions.indexOf("\nexport type PackageThumbActionState", generateStart);
  assert.ok(generateStart >= 0 && generateEnd > generateStart, "generateBrollMomentImpl not found");
  const generateImpl = actions.slice(generateStart, generateEnd);
  assert.match(generateImpl, /renderClipShot\(/);
  assert.doesNotMatch(generateImpl, /\bputObject\s*\(/);

  const route = readFileSync(join(SRC, "app/api/videos/[id]/broll/[momentId]/generate/route.ts"), "utf8");
  assert.match(route, /renderClipShot\(/);
  assert.doesNotMatch(route, /\bputObject\s*\(/);
});
