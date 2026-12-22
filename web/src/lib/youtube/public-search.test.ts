import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; });

test("RL30 channel search uses search type=channel only, never video search or captions", () => {
  const source = readFileSync(join(here, "public-search.ts"), "utf8");
  assert.match(source, /type=channel/);
  assert.doesNotMatch(source, /type=video|captions|timedtext|transcript/i);
});

test("RL30 searchChannelsByName returns up to 8 channel ids", async () => {
  const { searchChannelsByName } = await import("./public-search.ts");
  let seen = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    seen = String(input);
    return new Response(JSON.stringify({ items: [{ id: { channelId: "UC1" } }, { id: { channelId: "UC2" } }, { id: {} }] }));
  }) as typeof fetch;
  assert.deepEqual(await searchChannelsByName("chess", "k"), ["UC1", "UC2"]);
  assert.match(seen, /maxResults=8/);
});

test("searchChannelsByName passes an AbortSignal timeout to fetch", async () => {
  const { searchChannelsByName } = await import("./public-search.ts");
  let signal: AbortSignal | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return new Response(JSON.stringify({ items: [] }));
  }) as typeof fetch;
  await searchChannelsByName("chess", "k");
  assert.ok(signal instanceof AbortSignal);
});
