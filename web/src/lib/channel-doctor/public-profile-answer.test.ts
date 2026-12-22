import assert from "node:assert/strict";
import test from "node:test";
import { assembleIntelligence } from "../intelligence/assemble.ts";
import { buildPublicChannelProfile, publicProfileBrief, publicProfileClaims } from "../reference-library/public-profile.ts";
import { answerDoctorQuestion } from "./answer.ts";
import { CONNECT_ANSWER, connectCopy, PUBLIC_NEEDS_CONNECT, SWEEP_REFUSE } from "./copy.ts";
import type { DoctorAskCompleter } from "./types.ts";

const NOW = new Date("2026-10-07T12:00:00Z");
const profile = buildPublicChannelProfile({
  channel: { youtubeId: "UCpub", title: "Chess Corner", handle: null, subscriberCount: 900 },
  videos: Array.from({ length: 8 }, (_, i) => ({
    youtubeId: `v${i}`,
    channelYoutubeId: "UCpub",
    title: i % 2 ? `How to win ${i} games` : `My worst blunder ${i}`,
    publishedAt: new Date(NOW.getTime() - (i + 1) * 5 * 86_400_000),
    durationS: 700,
    viewCount: 100 * (i + 1),
  })),
  now: NOW,
})!;
const base = assembleIntelligence({ memoryOn: true });
const bundle = { ...base, claims: [...base.claims, ...publicProfileClaims(profile)] };
const publicBrief = publicProfileBrief(profile);
const input = { hasChannel: false, memoryOn: true, bundle, catalog: [], publicBrief };

test("not connected, no My channels entry: asks for the channel, not for Connect YouTube", async () => {
  const out = await answerDoctorQuestion({ ...input, publicBrief: null, question: "What should I make next?" });
  assert.equal(out.answer, connectCopy().connect);
  assert.doesNotMatch(out.answer, /connect/i);
});

test("public profile: CTR, retention and Rescue are never estimated", async () => {
  for (const question of ["What's my CTR?", "Why is my retention dropping?", "Which videos deserve rescue?"]) {
    const out = await answerDoctorQuestion({ ...input, question });
    assert.equal(out.answer, connectCopy().publicNeedsPrivate, question);
    assert.doesNotMatch(out.answer, /connect youtube/i);
    assert.equal(out.class, "connect");
  }
});

test("Connect YouTube is asked for only when it is offered", async (t) => {
  const before = process.env.TEAL_YOUTUBE_CONNECT;
  t.after(() => {
    if (before === undefined) delete process.env.TEAL_YOUTUBE_CONNECT;
    else process.env.TEAL_YOUTUBE_CONNECT = before;
  });
  process.env.TEAL_YOUTUBE_CONNECT = "1";
  assert.equal((await answerDoctorQuestion({ ...input, question: "What's my CTR?" })).answer, PUBLIC_NEEDS_CONNECT);
  assert.equal(
    (await answerDoctorQuestion({ ...input, publicBrief: null, question: "What should I make next?" })).answer,
    CONNECT_ANSWER,
  );
});

test("public profile: refusals still apply", async () => {
  const out = await answerDoctorQuestion({ ...input, question: "Rewrite every title" });
  assert.equal(out.answer, SWEEP_REFUSE);
});

test("public profile: strategy questions reach the model with the public brief", async () => {
  let seen: string | undefined;
  const completeAsk: DoctorAskCompleter = async (ask) => {
    seen = ask.channelBrief;
    return { answer: "Your how-to titles pull the most views — 50% of titles use that, so lean in.", claimIds: [], silence: false };
  };
  const out = await answerDoctorQuestion({ ...input, question: "What should I make next?", completeAsk });
  assert.equal(seen, publicBrief);
  assert.ok(out.usedLlm);
  assert.match(out.answer, /how-to/);
});

test("public profile without a model: playbook with the public-data intro", async () => {
  const out = await answerDoctorQuestion({ ...input, question: "What should I make next?" });
  assert.ok(out.answer.startsWith(connectCopy().publicIntro));
});

test("context chip brief rides along with the channel brief", async () => {
  let seen: string | undefined;
  const completeAsk: DoctorAskCompleter = async (ask) => {
    seen = ask.channelBrief;
    return { answer: "Try a story-led opening.", claimIds: [], silence: false };
  };
  await answerDoctorQuestion({ ...input, question: "What should I make next?", completeAsk, contextBrief: "CONTEXT the creator picked: Rival Chess" });
  assert.ok(seen?.startsWith(publicBrief));
  assert.match(seen ?? "", /Rival Chess/);
});
