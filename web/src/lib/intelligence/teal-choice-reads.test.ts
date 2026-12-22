import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assembleIntelligence, formatIntelligenceForEngine } from "./assemble.ts";
import {
  createMemoryChoiceSink,
  eventForAskUndo,
  eventForPackageChoice,
  eventForPackageUsed,
  eventForRecommendationAccepted,
  eventsForAskMutation,
  eventsForPackageCut,
  eventsForRecommendationsShown,
  recordTealChoiceEvents,
} from "./teal-choice-events.ts";
import {
  applyChoiceReadToIdentity,
  ChoiceLoopTenantError,
  choiceLoopWritesIdentity,
  readChannelChoiceLoop,
  sanitizeOwnedOutcomeJoin,
} from "./teal-choice-reads.ts";
import { IdentityLessonWriteError } from "../identity/lessons-guard.ts";
import { MIN_LESSON_EVIDENCE } from "./thresholds.ts";

const tenantA = { userId: "user-a", channelId: "channel-a" };

const packages = [
  { id: "pkg-a", slot: "a" as const, title: "Payoff title", job: "browse" as const, recommended: true, chosen: false },
  { id: "pkg-b", slot: "b" as const, title: "Search title", job: "search" as const, recommended: false, chosen: false },
  { id: "pkg-c", slot: "c" as const, title: "Returning title", job: "returning" as const, recommended: false, chosen: false },
];

function choose(slot: "a" | "b" | "c") {
  return packages.map((item) => ({ ...item, chosen: item.slot === slot }));
}

async function seedPackageChoices(
  channelId: string,
  userId: string,
  count: number,
  slot: "a" | "b" | "c",
  prefix: string,
) {
  const sink = createMemoryChoiceSink();
  const tenant = { userId, channelId };
  for (let i = 0; i < count; i++) {
    const videoId = `${prefix}-${i}`;
    // Produce auto-picks the recommended package (a system default), then the creator picks `slot`.
    const drafts = eventsForPackageCut({
      videoId,
      packages: choose("a").map((item) => ({ ...item, id: `${videoId}-${item.id}` })),
    });
    const picked = packages.find((item) => item.slot === slot)!;
    drafts.push(
      eventForPackageChoice({
        videoId,
        pkg: { ...picked, id: `${videoId}-${picked.id}`, chosen: true },
      }),
    );
    await recordTealChoiceEvents(drafts, tenant, sink);
  }
  return sink;
}

/** Produce's automatic default only: the creator never picked anything. */
async function seedProduceDefaultsOnly(channelId: string, userId: string, count: number, prefix: string) {
  const sink = createMemoryChoiceSink();
  for (let i = 0; i < count; i++) {
    const videoId = `${prefix}-${i}`;
    const drafts = eventsForPackageCut({
      videoId,
      packages: choose("b").map((item) => ({ ...item, id: `${videoId}-${item.id}` })),
    });
    await recordTealChoiceEvents(drafts, { userId, channelId }, sink);
  }
  return sink;
}

test("system defaults are not creator choices: Produce's auto-pick never becomes a title-slot preference", async () => {
  const sink = await seedProduceDefaultsOnly("channel-a", "user-a", MIN_LESSON_EVIDENCE + 2, "vid-default");
  const claims = readChannelChoiceLoop({
    channelId: "channel-a",
    memoryOn: true,
    events: sink.rows,
    outcomes: sink.rows
      .map((row) => row.videoId)
      .filter((id): id is string => Boolean(id))
      .map((videoId) => ({ videoId, appliedLesson: true, recommendChoose: false })),
  });
  assert.ok(!claims.some((claim) => claim.id === "choice:title-slot"));
  assert.ok(!claims.some((claim) => claim.id === "choice:outcome-join"));
});

test("a creator picking the package Produce defaulted to is still recorded as a creator choice", async () => {
  const sink = createMemoryChoiceSink();
  const videoId = "vid-same-pick";
  const drafts = eventsForPackageCut({
    videoId,
    packages: choose("a").map((item) => ({ ...item, id: `${videoId}-${item.id}` })),
  });
  await recordTealChoiceEvents(drafts, tenantA, sink);
  const [creator] = await recordTealChoiceEvents(
    [eventForPackageChoice({ videoId, pkg: { ...packages[0], id: `${videoId}-pkg-a`, chosen: true } })],
    tenantA,
    sink,
  );
  assert.equal(creator?.duplicate, false);
  assert.ok(sink.rows.some((row) => row.type === "option_selected" && row.provenanceJson.actor === "user"));
});

test("CE20 Memory OFF strips choice-loop reads; Identity/craft stay", async () => {
  const sink = await seedPackageChoices("channel-a", "user-a", MIN_LESSON_EVIDENCE, "b", "vid-mem");
  const events = sink.rows;
  const offLoop = readChannelChoiceLoop({ channelId: "channel-a", memoryOn: false, events });
  assert.equal(offLoop.length, 0);
  const off = assembleIntelligence({
    channelId: "channel-a",
    memoryOn: false,
    choiceEvents: events,
    identityVoice: [
      {
        id: "voice:identity:cadence",
        kind: "observation",
        scope: "identity",
        topic: "content",
        text: "Identity-owned captions: spoken sentences average ~12 words.",
        provenance: { sourceType: "creator_transcript", channelId: "channel-a" },
        freshness: "owned_upload",
      },
    ],
  });
  assert.ok(off.claims.some((claim) => claim.scope === "global"));
  assert.ok(off.claims.some((claim) => claim.id === "voice:identity:cadence"));
  assert.ok(!off.claims.some((claim) => claim.provenance.sourceType === "teal_choice"));
  const on = assembleIntelligence({ channelId: "channel-a", memoryOn: true, choiceEvents: events });
  assert.ok(on.claims.some((claim) => claim.id === "choice:title-slot"));
  assert.match(formatIntelligenceForEngine(on), /TEAL-native interactions/);
});

test("CE21 young n is silent; eligible n emits a title-slot hypothesis", async () => {
  const young = await seedPackageChoices("channel-a", "user-a", MIN_LESSON_EVIDENCE - 1, "b", "vid-young");
  const ready = await seedPackageChoices("channel-a", "user-a", MIN_LESSON_EVIDENCE, "b", "vid-ready");
  const youngClaims = readChannelChoiceLoop({ channelId: "channel-a", memoryOn: true, events: young.rows });
  const readyClaims = readChannelChoiceLoop({ channelId: "channel-a", memoryOn: true, events: ready.rows });
  assert.ok(!youngClaims.some((claim) => claim.id === "choice:title-slot"));
  const title = readyClaims.find((claim) => claim.id === "choice:title-slot");
  assert.ok(title);
  assert.equal(title.kind, "hypothesis");
  assert.match(title.text, /search titles on 5 of 5/);
  assert.doesNotMatch(title.text, /CTR\s*[=:]?\s*[+\d]/i);
  assert.match(title.text, /Not Identity/);
});

test("CE22 / ID8 choice-read apply refuses Identity writes", () => {
  assert.equal(choiceLoopWritesIdentity(), false);
  assert.throws(() => applyChoiceReadToIdentity(), IdentityLessonWriteError);
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "teal-choice-reads.ts"), "utf8");
  assert.doesNotMatch(src, /saveIdentityField|acceptTealSuggestion|seedYoutubeDerivedField/);
});

test("CE23 mixed-channel input is refused; channel B cannot see channel A", async () => {
  const a = await seedPackageChoices("channel-a", "user-a", MIN_LESSON_EVIDENCE, "b", "vid-a");
  const b = await seedPackageChoices("channel-b", "user-b", MIN_LESSON_EVIDENCE, "a", "vid-b");
  assert.throws(
    () =>
      readChannelChoiceLoop({
        channelId: "channel-a",
        memoryOn: true,
        events: [...a.rows, ...b.rows],
      }),
    ChoiceLoopTenantError,
  );
  const aClaims = readChannelChoiceLoop({ channelId: "channel-a", memoryOn: true, events: a.rows });
  const bClaims = readChannelChoiceLoop({ channelId: "channel-b", memoryOn: true, events: b.rows });
  assert.ok(aClaims.every((claim) => claim.provenance.channelId === "channel-a"));
  assert.ok(bClaims.every((claim) => claim.provenance.channelId === "channel-b"));
  assert.match(aClaims.find((claim) => claim.id === "choice:title-slot")?.text ?? "", /search/);
  assert.match(bClaims.find((claim) => claim.id === "choice:title-slot")?.text ?? "", /browse/);
  const leaked = assembleIntelligence({
    channelId: "channel-b",
    memoryOn: true,
    choiceEvents: a.rows,
  });
  assert.ok(!leaked.claims.some((claim) => claim.provenance.channelId === "channel-a"));
});

test("CE9/CE24 metrics never land in choice-loop claims or joins", async () => {
  const sink = await seedPackageChoices("channel-a", "user-a", MIN_LESSON_EVIDENCE, "b", "vid-metric");
  const poisoned = sink.rows.map((row, index) =>
    index === 0 ? { ...row, payloadJson: { ...row.payloadJson, ctr: 0.09, hold: 41, impressions: 4000 } } : row,
  );
  const claims = readChannelChoiceLoop({
    channelId: "channel-a",
    memoryOn: true,
    events: poisoned,
    outcomes: [
      { videoId: "vid-metric-0", appliedLesson: true, recommendChoose: true, ctr: 8.1, holdDelta: 12 } as never,
    ],
  });
  assert.equal(sanitizeOwnedOutcomeJoin({ videoId: "vid-x", appliedLesson: true, ctr: 4.2 }), null);
  assert.ok(claims.every((claim) => !/CTR\s*[=:]?\s*[+\d]|\+18%|hold\s*[=:]?\s*\d/i.test(claim.text)));
  assert.ok(claims.every((claim) => claim.provenance.sourceType === "teal_choice"));
});

test("CE10/CE25 no cross-channel aggregation helper", async () => {
  const eventsMod = (await import("./teal-choice-events.ts")) as Record<string, unknown>;
  const readsMod = (await import("./teal-choice-reads.ts")) as Record<string, unknown>;
  assert.equal(typeof eventsMod.aggregateTealChoiceEvents, "undefined");
  assert.equal(typeof readsMod.aggregateTealChoiceEvents, "undefined");
});

test("CE21/CE26 Rescue accept and Home shown use n; ignores are not rejects", async () => {
  const sink = createMemoryChoiceSink();
  const recs = Array.from({ length: MIN_LESSON_EVIDENCE }, (_, i) => ({
    kind: "rescue",
    title: `Held but buried ${i}`,
    claimIds: ["craft:packaging"],
    youtubeVideoId: `yt-rescue-${i}`,
  }));
  await recordTealChoiceEvents(eventsForRecommendationsShown({ day: "2026-09-20", recs }), tenantA, sink);
  for (let i = 0; i < MIN_LESSON_EVIDENCE; i++) {
    await recordTealChoiceEvents(
      [
        eventForRecommendationAccepted({
          kind: "rescue",
          identity: `yt-rescue-${i}`,
          youtubeVideoId: `yt-rescue-${i}`,
        }),
      ],
      tenantA,
      sink,
    );
  }
  const claims = readChannelChoiceLoop({ channelId: tenantA.channelId, memoryOn: true, events: sink.rows });
  const rescue = claims.find((claim) => claim.id === "choice:rescue-accept");
  const home = claims.find((claim) => claim.id === "choice:home-recs");
  assert.ok(rescue);
  assert.ok(home);
  assert.match(home.text, /Ignores are not rejects/);
  assert.ok(!sink.rows.some((row) => row.type === "recommendation_rejected"));
  assert.ok(!claims.some((claim) => /ignored|rejected/i.test(claim.id)));

  const youngShown = createMemoryChoiceSink();
  await recordTealChoiceEvents(
    eventsForRecommendationsShown({
      day: "2026-09-20",
      recs: recs.slice(0, 2),
    }),
    tenantA,
    youngShown,
  );
  const silent = readChannelChoiceLoop({
    channelId: tenantA.channelId,
    memoryOn: true,
    events: youngShown.rows,
  });
  assert.ok(!silent.some((claim) => claim.id === "choice:rescue-accept" || claim.id === "choice:home-recs"));
});

test("CE21 Ask undo is silent until applied n is eligible", async () => {
  const sink = createMemoryChoiceSink();
  for (let i = 0; i < MIN_LESSON_EVIDENCE; i++) {
    const mutation = eventsForAskMutation({
      videoId: `vid-ask-${i}`,
      block: "title",
      artifactId: `pkg-${i}`,
      before: { title: "A" },
      after: { title: "B" },
    });
    await recordTealChoiceEvents(mutation, tenantA, sink);
    if (i < 2) {
      await recordTealChoiceEvents(
        [eventForAskUndo({ videoId: `vid-ask-${i}`, block: "title", parentEventId: mutation[0]!.id! })],
        tenantA,
        sink,
      );
    }
  }
  const claims = readChannelChoiceLoop({ channelId: tenantA.channelId, memoryOn: true, events: sink.rows });
  const undo = claims.find((claim) => claim.id === "choice:ask-undo");
  assert.ok(undo);
  assert.match(undo.text, /undone on 2 of 5/);

  const young = createMemoryChoiceSink();
  const mutation = eventsForAskMutation({
    videoId: "vid-ask-young",
    block: "title",
    before: { title: "A" },
    after: { title: "B" },
  });
  await recordTealChoiceEvents(mutation, tenantA, young);
  const silent = readChannelChoiceLoop({ channelId: tenantA.channelId, memoryOn: true, events: young.rows });
  assert.ok(!silent.some((claim) => claim.id === "choice:ask-undo"));
});

test("CE24/CE27 outcome join uses flags only and does not replace the owned loop", async () => {
  const sink = await seedPackageChoices("channel-a", "user-a", MIN_LESSON_EVIDENCE, "b", "vid-join");
  for (let i = 0; i < MIN_LESSON_EVIDENCE; i++) {
    await recordTealChoiceEvents(
      [eventForPackageUsed({ videoId: `vid-join-${i}`, youtubeVideoId: `yt-join-${i}` })],
      tenantA,
      sink,
    );
  }
  const outcomes = Array.from({ length: MIN_LESSON_EVIDENCE }, (_, i) => ({
    videoId: `vid-join-${i}`,
    appliedLesson: true,
    recommendChoose: true,
  }));
  const claims = readChannelChoiceLoop({
    channelId: "channel-a",
    memoryOn: true,
    events: sink.rows,
    outcomes,
  });
  const join = claims.find((claim) => claim.id === "choice:outcome-join");
  assert.ok(join);
  assert.match(join.text, /owned applied lesson/);
  assert.match(join.text, /not in choice events/i);
  assert.doesNotMatch(join.text, /CTR\s*[=:]?\s*[+\d]/i);
  const youngJoin = readChannelChoiceLoop({
    channelId: "channel-a",
    memoryOn: true,
    events: sink.rows,
    outcomes: outcomes.slice(0, 2),
  });
  assert.ok(!youngJoin.some((claim) => claim.id === "choice:outcome-join"));
});

test("CE23 listing still requires channelId", () => {
  assert.throws(() => readChannelChoiceLoop({ channelId: "", memoryOn: true, events: [] }), ChoiceLoopTenantError);
});
