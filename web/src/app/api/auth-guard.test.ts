import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const API_ROOT = fileURLToPath(new URL("./", import.meta.url));
const read = (rel: string) => readFileSync(join(API_ROOT, rel), "utf8");

/** Creator-data routes: must call auth() and, when the path has [id], getOwnedVideo. */
const PROTECTED_ROUTES = [
  "library/route.ts",
  "videos/route.ts",
  "videos/[id]/route.ts",
  "videos/[id]/film/route.ts",
  "videos/[id]/progress/route.ts",
  "videos/[id]/choose-package/route.ts",
  "videos/[id]/thumb/[packageId]/route.ts",
  "videos/[id]/broll/[momentId]/generate/route.ts",
] as const;

/** Public by design. A new route.ts under api/ must be added here or to PROTECTED_ROUTES. */
const PUBLIC_ROUTES = [
  "health/route.ts",
  "auth/[...nextauth]/route.ts",
  "inngest/route.ts",
] as const;

const HTTP_METHOD = /export async function (GET|POST|PUT|PATCH|DELETE)\b/g;
const AUTH_CALL = /\bauth\s*\(/g;
const OWNED_VIDEO = /\bgetOwnedVideo\s*\(/;

function listRouteFiles(): string[] {
  return readdirSync(API_ROOT, { recursive: true, encoding: "utf8" })
    .map((rel) => rel.replaceAll("\\", "/"))
    .filter((rel) => rel === "route.ts" || rel.endsWith("/route.ts"))
    .sort();
}

test("every api/route.ts is classified as protected or public", () => {
  const classified = new Set<string>([...PROTECTED_ROUTES, ...PUBLIC_ROUTES]);
  const found = listRouteFiles();
  assert.deepEqual(found, [...classified].sort(), "add the new route to PROTECTED_ROUTES or PUBLIC_ROUTES");
});

test("each protected route calls auth() and returns 401 when signed out", () => {
  for (const file of PROTECTED_ROUTES) {
    const src = read(file);
    const methods = [...src.matchAll(HTTP_METHOD)];
    const authCalls = [...src.matchAll(AUTH_CALL)];
    assert.ok(methods.length > 0, `${file}: expected an exported HTTP method`);
    assert.ok(
      authCalls.length >= methods.length,
      `${file}: each HTTP method needs auth() (found ${authCalls.length} auth() for ${methods.length} methods)`,
    );
    assert.match(src, /status:\s*401/, `${file}: missing 401`);
    assert.match(src, /Unauthorized/, `${file}: missing Unauthorized body`);
  }
});

test("each [id] route checks ownership with getOwnedVideo", () => {
  for (const file of PROTECTED_ROUTES) {
    if (!file.includes("[id]")) continue;
    assert.match(read(file), OWNED_VIDEO, `${file}: expected getOwnedVideo`);
  }
});

test("nested package and moment lookups also join on the owned video id", () => {
  const thumb = read("videos/[id]/thumb/[packageId]/route.ts");
  assert.match(thumb, /eq\(\s*schema\.packages\.id,\s*packageId/);
  assert.match(thumb, /eq\(\s*schema\.packages\.videoId,\s*id/);

  const broll = read("videos/[id]/broll/[momentId]/generate/route.ts");
  assert.match(broll, /eq\(\s*schema\.brollMoments\.id,\s*momentId/);
  assert.match(broll, /eq\(\s*schema\.brollMoments\.videoId,\s*id/);

  const choose = read("videos/[id]/choose-package/route.ts");
  assert.match(choose, /recordPackageChoice\(\s*id,\s*parsed\.data\.packageId\s*\)/);
});

test("protected routes do not take userId from the request body or query", () => {
  for (const file of PROTECTED_ROUTES) {
    const src = read(file);
    assert.doesNotMatch(src, /searchParams\.get\(\s*["']userId["']\s*\)/, file);
    assert.doesNotMatch(src, /\b(?:body|parsed(?:Body)?(?:\.data)?)\.userId\b/, file);
  }
});

test("public routes stay unsigned (Inngest / Auth.js / health)", () => {
  const health = read("health/route.ts");
  assert.doesNotMatch(health, AUTH_CALL);
  assert.match(health, /\bcheckHealth\s*\(/);

  const nextAuth = read("auth/[...nextauth]/route.ts");
  assert.match(nextAuth, /export const \{ GET, POST \} = handlers/);

  const inngest = read("inngest/route.ts");
  assert.doesNotMatch(inngest, AUTH_CALL);
  assert.match(inngest, /\bserve\s*\(/);
});
