import assert from "node:assert/strict";
import test from "node:test";
import { functions } from "@/inngest/functions";
import { accountR2Purge, youtubeDataPurgeDaily } from "@/inngest/functions/privacy";

type Step = { run: <T>(name: string, fn: () => Promise<T>) => Promise<T> };

test("privacy jobs are registered with Inngest", () => {
  assert.ok(functions.includes(accountR2Purge));
  assert.ok(functions.includes(youtubeDataPurgeDaily));
});

test("account R2 purge refuses anything but creator or Video prefixes", async () => {
  const handler = accountR2Purge["fn"] as (input: { event: { data: unknown }; step: Step }) => Promise<unknown>;
  for (const prefixes of [["/"], [""], ["identity/"], "identity/u1/", [42]]) {
    await assert.rejects(
      handler({ event: { data: { prefixes } }, step: { run: async (_n, fn) => fn() } }),
      /prefixes only/,
    );
  }
});

test("daily YouTube purge runs before the catalog refresh", () => {
  const triggers = (youtubeDataPurgeDaily as unknown as { opts: { triggers: Array<{ cron?: string }> } }).opts.triggers;
  assert.equal(triggers[0].cron, "30 5 * * *");
});
