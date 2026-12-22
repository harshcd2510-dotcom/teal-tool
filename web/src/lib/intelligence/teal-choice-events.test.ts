import assert from "node:assert/strict";
import test from "node:test";
import { hasRecommendChooseLoop, judgePublishedOutcome, mayApplyAsChannelLesson } from "./learning.ts";
import {
  TEAL_CHOICE_EVENT_SCHEMA_VERSION,
  TEAL_CHOICE_EVENT_TYPES,
  INTERVENTION_STAGES,
  tealDigest,
  tealEventsAreNotOutcomeStages,
  choiceIdempotencyKey,
  createMemoryChoiceSink,
  eventForAskUndo,
  eventForHookGenerated,
  eventForPackageChoice,
  eventForPackageUsed,
  eventForRecommendationAccepted,
  eventsForAskMutation,
  eventsForPackageCut,
  eventsForRecommendationsShown,
  eventsForRescuePackages,
  listTealChoiceEventsForChannel,
  ownedLoopStillUsesInterventionStages,
  prepareTealChoiceEvent,
  recordTealChoiceEvents,
  sanitizeChoicePayload,
  walkLineage,
  youtubeMetricKeysIn,
} from "./teal-choice-events.ts";

const tenantA = { userId: "user-a", channelId: "channel-a" };
const tenantB = { userId: "user-b", channelId: "channel-b" };

const packages = [
  { id: "pkg-a", slot: "a", title: "Payoff title", job: "browse", recommended: true, chosen: true },
  { id: "pkg-b", slot: "b", title: "Search title", job: "search", recommended: false, chosen: false },
  { id: "pkg-c", slot: "c", title: "Returning title", job: "returning", recommended: false, chosen: false },
];

test("CE1 unknown event type is refused", () => {
  const prepared = prepareTealChoiceEvent(
    {
      type: "metrics",
      idempotencyKey: "x",
      provenance: { surface: "produce", actor: "system" },
    },
    tenantA,
  );
  assert.equal(prepared.ok, false);
  if (!prepared.ok) assert.match(prepared.reason, /unknown event type/);
});

test("CE2 unsupported schemaVersion is refused; v1 is stored", () => {
  const bad = prepareTealChoiceEvent(
    {
      type: "option_selected",
      schemaVersion: 2,
      idempotencyKey: "x",
      provenance: { surface: "workspace", actor: "user" },
    },
    tenantA,
  );
  assert.equal(bad.ok, false);
  const good = prepareTealChoiceEvent(
    {
      type: "option_selected",
      idempotencyKey: "x",
      provenance: { surface: "workspace", actor: "user" },
      payload: { slot: "b", title: "Search title" },
    },
    tenantA,
  );
  assert.equal(good.ok, true);
  if (good.ok) assert.equal(good.row.schemaVersion, TEAL_CHOICE_EVENT_SCHEMA_VERSION);
});

test("CE3/CE4/CE15 timestamp, tenant, and attribution", () => {
  assert.equal(
    prepareTealChoiceEvent(
      { type: "option_shown", idempotencyKey: "x", provenance: { surface: "produce", actor: "system" } },
      { userId: "user-a" },
    ).ok,
    false,
  );
  const prepared = prepareTealChoiceEvent(
    {
      type: "option_shown",
      videoId: "vid-1",
      artifactKind: "package",
      artifactId: "pkg-b",
      optionId: "b",
      idempotencyKey: "x",
      provenance: { surface: "produce", actor: "system" },
      payload: { slot: "b", title: "Search title" },
    },
    tenantA,
  );
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  assert.ok(prepared.row.occurredAt instanceof Date);
  assert.equal(prepared.row.userId, "user-a");
  assert.equal(prepared.row.channelId, "channel-a");
  assert.equal(prepared.row.videoId, "vid-1");
  assert.equal(prepared.row.artifactId, "pkg-b");
});

test("CE6 retries do not duplicate", async () => {
  const sink = createMemoryChoiceSink();
  const drafts = eventsForPackageCut({ videoId: "vid-1", packages });
  const first = await recordTealChoiceEvents(drafts, tenantA, sink);
  const second = await recordTealChoiceEvents(drafts, tenantA, sink);
  assert.ok(first.every((row) => !row.duplicate));
  assert.ok(second.every((row) => row.duplicate));
  const listed = await listTealChoiceEventsForChannel(sink, tenantA.channelId);
  assert.equal(listed.length, first.length);
});

test("CE5 tenant isolation: channel A cannot list channel B", async () => {
  const sink = createMemoryChoiceSink();
  await recordTealChoiceEvents(eventsForPackageCut({ videoId: "vid-a", packages }), tenantA, sink);
  await recordTealChoiceEvents(
    eventsForPackageCut({ videoId: "vid-b", packages: packages.map((item) => ({ ...item, id: `${item.id}-b` })) }),
    tenantB,
    sink,
  );
  const a = await listTealChoiceEventsForChannel(sink, tenantA.channelId, { userId: tenantA.userId });
  const b = await listTealChoiceEventsForChannel(sink, tenantB.channelId, { userId: tenantB.userId });
  assert.ok(a.length > 0);
  assert.ok(b.length > 0);
  assert.ok(a.every((row) => row.channelId === "channel-a" && row.userId === "user-a"));
  assert.ok(b.every((row) => row.channelId === "channel-b" && row.userId === "user-b"));
  assert.throws(() => {
    void listTealChoiceEventsForChannel(sink, "");
  });
});

test("progressive thumbnail then script hook walks to the persisted package proposal", async () => {
  const sink = createMemoryChoiceSink();
  const packagesOnly = eventsForPackageCut({ videoId: "vid-progressive", packages });
  await recordTealChoiceEvents(packagesOnly, tenantA, sink);
  const proposal = packagesOnly.find((event) => event.type === "artifact_generated" && event.artifactKind === "package");
  assert.ok(proposal?.id);

  await recordTealChoiceEvents(
    [eventForHookGenerated({ videoId: "vid-progressive", hook: { id: "sec-0", title: "Hook" }, proposalEventId: proposal.id })],
    tenantA,
    sink,
  );

  const events = await listTealChoiceEventsForChannel(sink, tenantA.channelId, { videoId: "vid-progressive" });
  const hook = events.find((event) => event.artifactKind === "hook");
  assert.ok(hook);
  assert.equal(hook.proposalEventId, proposal.id);
  const chain = walkLineage(events, hook.id);
  assert.ok(chain.some((event) => event.id === proposal.id));
});

test("CE7/CE16 proposal → shown → selected → edited lineage", async () => {
  const sink = createMemoryChoiceSink();
  const cut = eventsForPackageCut({ videoId: "vid-1", packages, hook: { id: "sec-0", title: "Hook" } });
  await recordTealChoiceEvents(cut, tenantA, sink);
  const shown = cut.filter((event) => event.type === "option_shown");
  assert.equal(shown.length, 3);
  const selected = cut.find((event) => event.type === "option_selected");
  assert.ok(selected);
  assert.equal(selected!.optionId, "a");
  assert.ok(!cut.some((event) => event.type === "option_selected" && event.optionId !== "a"));

  const shownB = shown.find((event) => event.optionId === "b")!;
  const userChoice = eventForPackageChoice({
    videoId: "vid-1",
    pkg: packages[1]!,
    proposalEventId: shownB.id ?? null,
  });
  await recordTealChoiceEvents([userChoice], tenantA, sink);

  const mutation = eventsForAskMutation({
    videoId: "vid-1",
    block: "title",
    artifactId: "pkg-b",
    optionId: "b",
    proposalEventId: shownB.id ?? null,
    before: { title: "Search title" },
    after: { title: "Quieter search title" },
    prompt: "make the title quieter please, here is a giant unused prompt ".repeat(20),
  });
  await recordTealChoiceEvents(mutation, tenantA, sink);

  const events = await listTealChoiceEventsForChannel(sink, tenantA.channelId, { videoId: "vid-1" });
  const edited = events.find((event) => event.type === "artifact_edited");
  assert.ok(edited);
  const chain = walkLineage(events, edited!.id);
  const types = chain.map((event) => event.type);
  assert.ok(types.includes("artifact_edited"));
  assert.ok(types.includes("producer_mutation_applied"));
  assert.equal(edited!.payloadJson.prompt, undefined);
  assert.equal(typeof edited!.payloadJson.promptDigest, "string");
  assert.equal(edited!.payloadJson.before && (edited!.payloadJson.before as { title?: string }).title, "Search title");
  assert.equal(
    (edited!.payloadJson.after as { title?: string }).title,
    "Quieter search title",
  );
});

test("CE8 undo points at the applied mutation", async () => {
  const sink = createMemoryChoiceSink();
  const mutation = eventsForAskMutation({
    videoId: "vid-1",
    block: "hook",
    artifactId: "sec-0",
    before: { talkingDigest: "aaa" },
    after: { talkingDigest: "bbb" },
  });
  await recordTealChoiceEvents(mutation, tenantA, sink);
  const appliedId = mutation[0]!.id!;
  await recordTealChoiceEvents(
    [eventForAskUndo({ videoId: "vid-1", block: "hook", parentEventId: appliedId, undoneInterventionId: "int-1" })],
    tenantA,
    sink,
  );
  const events = await listTealChoiceEventsForChannel(sink, tenantA.channelId);
  const undone = events.find((event) => event.type === "producer_mutation_undone");
  assert.ok(undone);
  assert.equal(undone!.parentEventId, appliedId);
  const chain = walkLineage(events, undone!.id);
  assert.equal(chain[1]?.type, "producer_mutation_applied");
});

test("CE9/CE11 YouTube metrics, prompts, and secrets are refused", () => {
  const { payload, refusedKeys } = sanitizeChoicePayload({
    title: "Keep this title",
    ctr: 0.08,
    browseCtr: 8.1,
    impressions: 12000,
    hold: 44,
    viewCount: 999,
    lift: "+18%",
    evidence: ["hold=70% vs peer median 40%", "views=100 vs peer median 8000"],
    prompt: "full producer conversation that must not persist",
    apiKey: "sk-secret",
    token: "ya29.token",
    nested: { impressionsCtr: 0.12, retention: 0.4 },
  });
  assert.equal(payload.title, "Keep this title");
  assert.equal(payload.ctr, undefined);
  assert.equal(payload.browseCtr, undefined);
  assert.equal(payload.impressions, undefined);
  assert.equal(payload.hold, undefined);
  assert.equal(payload.viewCount, undefined);
  assert.equal(payload.lift, undefined);
  assert.equal(payload.evidence, undefined);
  assert.equal(payload.prompt, undefined);
  assert.equal(payload.apiKey, undefined);
  assert.equal(payload.token, undefined);
  assert.ok(refusedKeys.includes("ctr"));
  assert.ok(refusedKeys.includes("prompt"));
  assert.deepEqual(youtubeMetricKeysIn(payload), []);
});

test("CE10 no cross-channel aggregation helper; list requires channelId", async () => {
  const sink = createMemoryChoiceSink();
  await recordTealChoiceEvents(eventsForPackageCut({ videoId: "vid-a", packages }), tenantA, sink);
  const listed = await listTealChoiceEventsForChannel(sink, tenantA.channelId);
  assert.ok(listed.every((row) => row.channelId === tenantA.channelId));
  assert.equal(
    typeof (await import("./teal-choice-events.ts") as Record<string, unknown>).aggregateTealChoiceEvents,
    "undefined",
  );
});

test("CE12/CE14 owned intervention loop is unchanged and separate", () => {
  assert.deepEqual([...INTERVENTION_STAGES], ["recommended", "chose", "changed", "published", "metrics", "lesson"]);
  assert.equal(tealEventsAreNotOutcomeStages(), true);
  assert.ok(!TEAL_CHOICE_EVENT_TYPES.includes("metrics" as never));
  assert.ok(!TEAL_CHOICE_EVENT_TYPES.includes("lesson" as never));
  assert.equal(
    ownedLoopStillUsesInterventionStages([
      { stage: "recommended", actor: "system" },
      { stage: "chose", actor: "user" },
      { stage: "changed", actor: "user" },
    ]),
    true,
  );
  assert.equal(
    hasRecommendChooseLoop([
      { stage: "recommended", actor: "system" },
      { stage: "chose", actor: "user" },
    ]),
    true,
  );
  assert.equal(
    hasRecommendChooseLoop([
      { stage: "artifact_generated", actor: "system" },
      { stage: "option_selected", actor: "user" },
    ]),
    false,
  );
  // Produce's automatic default is a system "chose" row, not a creator choice.
  assert.equal(
    hasRecommendChooseLoop([
      { stage: "recommended", actor: "system" },
      { stage: "chose", actor: "system" },
    ]),
    false,
  );
  const lesson = judgePublishedOutcome({
    comparableN: 8,
    impressions: 5000,
    thisHold: 60,
    baselineHold: 40,
    thisBrowseCtr: null,
    baselineBrowseCtr: null,
    hadRecommendChoose: true,
  });
  assert.equal(lesson.status, "lesson");
  assert.equal(mayApplyAsChannelLesson(lesson), true);
});

test("CE17 package_used stores YouTube id and refuses CTR", () => {
  const draft = eventForPackageUsed({ videoId: "vid-1", packageId: "pkg-a", youtubeVideoId: "yt-live" });
  const poisoned = prepareTealChoiceEvent(
    { ...draft, payload: { ...draft.payload, ctr: 0.09, impressions: 4000, hold: 41 } },
    tenantA,
  );
  assert.equal(poisoned.ok, true);
  if (!poisoned.ok) return;
  assert.equal(poisoned.row.payloadJson.youtubeVideoId, "yt-live");
  assert.equal(poisoned.row.payloadJson.ctr, undefined);
  assert.equal(poisoned.row.payloadJson.impressions, undefined);
  assert.equal(poisoned.row.payloadJson.hold, undefined);
  assert.ok(poisoned.refusedKeys.includes("ctr"));
});

test("CE18 recommendation shown/accepted omit evidence metrics", () => {
  const shown = eventsForRecommendationsShown({
    day: "2026-09-02",
    recs: [
      {
        kind: "rescue",
        title: "Held but buried",
        claimIds: ["craft:packaging"],
        youtubeVideoId: "yt-keep",
      },
    ],
  });
  assert.equal(shown[0]!.payload?.evidence, undefined);
  const prepared = prepareTealChoiceEvent(shown[0]!, tenantA);
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  assert.equal(prepared.row.payloadJson.youtubeVideoId, "yt-keep");
  assert.equal(prepared.row.payloadJson.kind, "rescue");
  assert.equal(prepared.row.idempotencyKey, choiceIdempotencyKey(["rec_shown", "2026-09-02", "rescue", "yt-keep"]));

  const accepted = eventForRecommendationAccepted({
    kind: "rescue",
    identity: "yt-keep",
    videoId: "vid-rescue",
    youtubeVideoId: "yt-keep",
    claimIds: ["craft:packaging"],
  });
  const acceptedPrepared = prepareTealChoiceEvent(accepted, tenantA);
  assert.equal(acceptedPrepared.ok, true);
  if (!acceptedPrepared.ok) return;
  assert.equal(acceptedPrepared.row.payloadJson.evidence, undefined);
});

test("CE13 recorder skip on invalid drafts does not throw; templates/outcomes untouched", async () => {
  const sink = createMemoryChoiceSink();
  const result = await recordTealChoiceEvents(
    [
      { type: "not-a-type", idempotencyKey: "bad", provenance: { surface: "produce", actor: "system" } },
      eventForPackageUsed({ videoId: "vid-1", youtubeVideoId: "yt-1" }),
    ],
    tenantA,
    sink,
  );
  assert.equal(result.length, 1);
  assert.equal(result[0]!.type, "package_used");
});

test("Rescue generate shows options and does not auto-select", () => {
  const events = eventsForRescuePackages({
    videoId: "vid-r",
    youtubeVideoId: "yt-keep",
    packages: packages.map((item) => ({ ...item, chosen: false })),
  });
  assert.ok(events.some((event) => event.type === "artifact_generated"));
  assert.equal(events.filter((event) => event.type === "option_shown").length, 3);
  assert.equal(events.filter((event) => event.type === "option_selected").length, 0);
});

test("content digest is stable for identical edits (retry key)", () => {
  const a = eventsForAskMutation({
    videoId: "vid-1",
    block: "title",
    artifactId: "pkg-a",
    before: { title: "A" },
    after: { title: "B" },
  });
  const b = eventsForAskMutation({
    videoId: "vid-1",
    block: "title",
    artifactId: "pkg-a",
    before: { title: "A" },
    after: { title: "B" },
  });
  assert.equal(a[0]!.idempotencyKey, b[0]!.idempotencyKey);
  assert.equal(tealDigest({ title: "A" }), tealDigest({ title: "A" }));
});
