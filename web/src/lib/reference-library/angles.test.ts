import assert from "node:assert/strict";
import test from "node:test";
import { anglesPrompt, pitchAngles } from "./angles.ts";

const source = { title: "I Sold Twitch For $970 Million", description: "x".repeat(900), channelTitle: "Hard Knocks", readingLabel: "18× usual", durationS: 900 };
const good = { angles: [1, 2, 3].map((i) => ({ title: `Title ${i}`, hook: `Hook ${i}` })) };

test("RL36 prompt carries the breakout reading, truncates description to 500, includes Identity and Memory only when given", () => {
  const withAll = anglesPrompt(source, { identity: "- Niche: chess", channelMemory: "Packaging: faces work" });
  assert.match(withAll.user, /18× usual/);
  assert.match(withAll.user, /Niche: chess/);
  assert.match(withAll.user, /faces work/);
  assert.ok(!withAll.user.includes("x".repeat(501)));
  const bare = anglesPrompt(source, { identity: null, channelMemory: null });
  assert.doesNotMatch(bare.user, /Channel memory/);
  assert.doesNotMatch(bare.user, /Who the creator is/);
});

test("RL36 exactly 3 angles within length caps; one retry after invalid output", async () => {
  assert.deepEqual(await pitchAngles(source, { identity: null, channelMemory: null }, async () => good), good.angles);
  const tooLong = { angles: [{ title: "t".repeat(101), hook: "h" }, ...good.angles.slice(1)] };
  let calls = 0;
  const out = await pitchAngles(source, { identity: null, channelMemory: null }, async () => { calls += 1; return calls === 1 ? tooLong : good; });
  assert.deepEqual(out, good.angles);
  assert.equal(calls, 2);
});

test("RL36 two invalid outputs, a thrown call, or no LLM → null", async () => {
  assert.equal(await pitchAngles(source, { identity: null, channelMemory: null }, async () => ({ angles: [] })), null);
  assert.equal(await pitchAngles(source, { identity: null, channelMemory: null }, async () => { throw new Error("down"); }), null);
  assert.equal(await pitchAngles(source, { identity: null, channelMemory: null }, null), null);
});
