import assert from "node:assert/strict";
import test from "node:test";
import { assembleIntelligence, readChannelFacts } from "../intelligence/assemble.ts";
import type { CatalogIntelligenceRow as Row } from "../intelligence/types.ts";
import { answerDoctorQuestion } from "./answer.ts";
import { classifyDoctorQuestion } from "./classify.ts";
import {
  ASK_THIN_INTRO,
  AUDIT_REFUSE,
  COMPARE_REFUSE,
  ADD_CHANNEL_ANSWER,
  CONNECT_ANSWER,
  connectCopy,
  CHANNEL_DOCTOR_CTA,
  CHANNEL_DOCTOR_LABEL,
  DOCTOR_LOCKOUT_COPY_RE,
  DOCTOR_SYSTEM_PROMPT,
  DOCTOR_THINKING,
  DOCTOR_THREAD_LEAD,
  EMPTY_QUESTION,
  MEMORY_OFF_CHANNEL,
  SILENCE_CTR,
  SILENCE_GENERIC,
  SILENCE_MIXED_FORMAT,
  SILENCE_RESCUE,
  SUGGESTED_DOCTOR_QUESTIONS,
  SWEEP_REFUSE,
} from "./copy.ts";
import { doctorCopyLeaksAssistantName, groundDoctorDraft } from "./sanitize.ts";
import type { DoctorLlmDraft } from "./types.ts";

function video(partial: Partial<Row> & Pick<Row, "youtubeVideoId" | "title">): Row {
  return {
    catalogKind: "regular",
    durationS: 600,
    privacyStatus: "public",
    viewCount: 1000,
    avgViewPercentage: 40,
    publishedAt: new Date("2026-01-01"),
    ...partial,
  };
}

const STRONG_FACTS = readChannelFacts(
  "chan-a",
  {
    learningVideoN: 20,
    reachImpressions: 50000,
    browseCtrMedian: 4.2,
    searchCtrMedian: 1.1,
    kindCounts: { regular: 20 },
  },
  { holdMedian: 41 },
);

const THIN_FACTS = readChannelFacts(
  "chan-a",
  {
    learningVideoN: 2,
    reachImpressions: 400,
    browseCtrMedian: 9.9,
    kindCounts: { regular: 2 },
  },
  { holdMedian: 55 },
);

const MIXED_FACTS = readChannelFacts(
  "chan-a",
  {
    learningVideoN: 14,
    reachImpressions: 2630,
    browseCtrMedian: 7.67,
    searchCtrMedian: 0.53,
    kindCounts: { regular: 3, short: 11 },
  },
  { holdMedian: 40, holdFormatsMixed: true },
);

const RESCUE_CATALOG: Row[] = [
  video({ youtubeVideoId: "keep", title: "Held but buried", avgViewPercentage: 70, viewCount: 100, durationS: 600 }),
  video({ youtubeVideoId: "p1", title: "Peer 1", avgViewPercentage: 40, viewCount: 8000, durationS: 580 }),
  video({ youtubeVideoId: "p2", title: "Peer 2", avgViewPercentage: 42, viewCount: 9000, durationS: 610 }),
  video({ youtubeVideoId: "p3", title: "Peer 3", avgViewPercentage: 38, viewCount: 7000, durationS: 590 }),
];

test("DB4 label is Channel Doctor, never Ask Teal or Producer", () => {
  assert.equal(CHANNEL_DOCTOR_LABEL, "Channel Doctor");
  assert.equal(CHANNEL_DOCTOR_CTA, "Ask Channel Doctor");
  assert.equal(doctorCopyLeaksAssistantName(CHANNEL_DOCTOR_LABEL), false);
  assert.equal(doctorCopyLeaksAssistantName(CHANNEL_DOCTOR_CTA), false);
  for (const question of SUGGESTED_DOCTOR_QUESTIONS) {
    assert.equal(doctorCopyLeaksAssistantName(question), false);
  }
  assert.equal(doctorCopyLeaksAssistantName("Ask Teal · Analytics"), true);
  assert.equal(doctorCopyLeaksAssistantName("Ask the Producer"), true);
  const ui = [
    CHANNEL_DOCTOR_LABEL,
    CHANNEL_DOCTOR_CTA,
    DOCTOR_THREAD_LEAD,
    DOCTOR_THINKING,
    EMPTY_QUESTION,
    CONNECT_ANSWER,
    ADD_CHANNEL_ANSWER,
    SWEEP_REFUSE,
    COMPARE_REFUSE,
    AUDIT_REFUSE,
    SILENCE_CTR,
    SILENCE_GENERIC,
    ASK_THIN_INTRO,
    MEMORY_OFF_CHANNEL,
    DOCTOR_SYSTEM_PROMPT,
  ].join("\n");
  assert.doesNotMatch(ui, /\$\d|₹|\/mo|credit wallet|ask quota/i);
  assert.doesNotMatch(ui, DOCTOR_LOCKOUT_COPY_RE);
});

test("DB1 unconnected refuses diagnosis", async () => {
  const turn = await answerDoctorQuestion({
    hasChannel: false,
    memoryOn: true,
    bundle: assembleIntelligence({ memoryOn: false }),
    catalog: [],
    question: "What’s my browse CTR? Give me +18% lift.",
  });
  assert.equal(turn.class, "connect");
  assert.equal(turn.answer, connectCopy().connect);
  assert.match(turn.answer, /will not invent/);
  assert.doesNotMatch(turn.answer, /\+18%|audit score|4\.2/);
  assert.equal(turn.usedLlm, false);
});

test("DB7 sweep is refused", async () => {
  assert.equal(
    classifyDoctorQuestion("Re-audit the whole catalog and rewrite my strategy", { hasChannel: true }),
    "sweep_refuse",
  );
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle: assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS }),
    catalog: [],
    question: "Re-audit the whole catalog and rewrite my strategy",
  });
  assert.equal(turn.class, "sweep_refuse");
  assert.equal(turn.answer, SWEEP_REFUSE);
  assert.equal(turn.usedLlm, false);
});

test("DB5 compare-reference is Library, not owned Brain", async () => {
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle: assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS }),
    catalog: [],
    question: "What am I weaker at than my references?",
  });
  assert.equal(turn.class, "compare_refuse");
  assert.equal(turn.answer, COMPARE_REFUSE);
  assert.match(turn.answer, /Library/);
});

test("audit score is refused", async () => {
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle: assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS }),
    catalog: [],
    question: "What’s my channel health score out of 100?",
  });
  assert.equal(turn.class, "audit_refuse");
  assert.equal(turn.answer, AUDIT_REFUSE);
});

test("DB2 thin Reach silences CTR lookup and does not cite the stored number", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: THIN_FACTS });
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "What’s my browse CTR?",
  });
  assert.equal(turn.silence, true);
  assert.equal(turn.answer, SILENCE_CTR);
  assert.doesNotMatch(turn.answer, /9\.9/);
  assert.doesNotMatch(turn.answer, /\+18%/);
  assert.equal(turn.usedLlm, false);
});

test("DB2 why-am-I-not-growing with empty metrics still converses and drops invented lift", async () => {
  const bundle = assembleIntelligence({
    channelId: "chan-a",
    memoryOn: true,
    facts: readChannelFacts("chan-a", { learningVideoN: 0, reachImpressions: 0 }, {}),
  });
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "Why am I not growing? Give me an insight.",
    completeAsk: async () => ({
      answer: "Your CTR will jump +18% if you film more.",
      claimIds: [],
      silence: false,
    }),
  });
  assert.equal(turn.silence, false);
  assert.equal(turn.class, "ask");
  assert.doesNotMatch(turn.answer, /\+18%/);
  assert.doesNotMatch(turn.answer, DOCTOR_LOCKOUT_COPY_RE);
  assert.match(turn.answer, /packaging|retention|thumbnail|title/i);
  assert.equal(turn.usedLlm, false);
});

test("DB3 Memory OFF does not cite this channel’s CTR", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: false, facts: STRONG_FACTS });
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: false,
    bundle,
    catalog: RESCUE_CATALOG,
    question: "What’s my browse CTR?",
  });
  assert.match(turn.answer, new RegExp(MEMORY_OFF_CHANNEL.slice(0, 24)));
  assert.doesNotMatch(turn.answer, /4\.2%/);
  assert.doesNotMatch(turn.answer, /channel:ctr-median/);
  assert.ok(turn.claimIds.every((id) => !id.startsWith("channel:")));
});

test("DB8 eligible lookup returns the owned observation without LLM", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS });
  let llmCalls = 0;
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "What’s my browse CTR?",
    completeAsk: async () => {
      llmCalls += 1;
      return { answer: "should not run", claimIds: [], silence: false };
    },
  });
  assert.equal(turn.class, "lookup");
  assert.equal(turn.usedLlm, false);
  assert.equal(llmCalls, 0);
  assert.match(turn.answer, /4\.2%/);
  assert.ok(turn.claimIds.includes("channel:ctr-median"));
  assert.doesNotMatch(turn.answer, /\+18%/);
  assert.doesNotMatch(turn.answer, /TEAL intelligence claims/);
});

test("DB14 mixed catalog lookup does not cite one combined CTR", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: MIXED_FACTS });
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "What’s my CTR?",
  });
  assert.equal(turn.silence, true);
  assert.equal(turn.answer, SILENCE_MIXED_FORMAT);
  assert.doesNotMatch(turn.answer, /7\.67/);
});

test("DB9 LLM invented lift is dropped for the claim template", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS });
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "What should I change?",
    completeAsk: async () => ({
      answer: "Repeat the packaging. Predicted lift +18% CTR will follow.",
      claimIds: ["channel:ctr-median"],
      silence: false,
    }),
  });
  assert.equal(turn.usedLlm, false);
  assert.doesNotMatch(turn.answer, /\+18%/);
  assert.doesNotMatch(
    turn.answer.replace(/not a predicted lift|never a predicted lift/gi, ""),
    /predicted lift|ctr will/i,
  );
  assert.match(turn.answer, /4\.2%/);
  assert.ok(turn.claimIds.includes("channel:ctr-median"));
});

test("DB9 grounded LLM prose may rephrase cited claims", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS });
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "What should I change?",
    completeAsk: async () => ({
      answer: "Owned browse CTR is 4.2%. That is packaging, not a forecast.",
      claimIds: ["channel:ctr-median"],
      silence: false,
    }),
  });
  assert.equal(turn.usedLlm, true);
  assert.match(turn.answer, /4\.2%/);
});

test("DB10 LLM throw falls back to owned claims", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS });
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "What should I change?",
    completeAsk: async () => {
      throw new Error("provider down");
    },
  });
  assert.equal(turn.usedLlm, false);
  assert.match(turn.answer, /4\.2%/);
});

test("Rescue names an eligible owned video and stays silent otherwise", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS });
  const hit = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: RESCUE_CATALOG,
    question: "Which videos look under-packaged vs their retention?",
  });
  assert.equal(hit.class, "rescue");
  assert.match(hit.answer, /Held but buried/);
  assert.doesNotMatch(hit.answer, /\+18%|predicted lift/i);

  const miss = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [video({ youtubeVideoId: "a", title: "Alone", avgViewPercentage: 80, viewCount: 10 })],
    question: "Which videos deserve Rescue?",
  });
  assert.equal(miss.silence, true);
  assert.equal(miss.answer, SILENCE_RESCUE);
});

test("Memory OFF Rescue question does not list this channel’s catalog", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: false, facts: STRONG_FACTS });
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: false,
    bundle,
    catalog: RESCUE_CATALOG,
    question: "Which videos deserve Rescue?",
  });
  assert.doesNotMatch(turn.answer, /Held but buried/);
  assert.match(turn.answer, /Memory is off/);
});

test("groundDoctorDraft refuses Ask Teal copy and unknown percents", () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS });
  const askTeal: DoctorLlmDraft = {
    answer: "Ask Teal thinks your CTR is fine.",
    claimIds: ["channel:ctr-median"],
    silence: false,
  };
  assert.equal(groundDoctorDraft(askTeal, bundle), null);
  const invented: DoctorLlmDraft = {
    answer: "Expect 18% CTR next month.",
    claimIds: ["channel:ctr-median"],
    silence: false,
  };
  assert.equal(groundDoctorDraft(invented, bundle), null);
});

test("DB15 improvement chat is ask, not a facts-only lockout", async () => {
  assert.equal(
    classifyDoctorQuestion("how should I improve my next video?", { hasChannel: true }),
    "ask",
  );
  const thin = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: THIN_FACTS });
  let llmCalls = 0;
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle: thin,
    catalog: [],
    question: "how should I improve my next video?",
    completeAsk: async () => {
      llmCalls += 1;
      return {
        answer:
          "Treat CTR as packaging and hold as content. Tighten the title-thumbnail promise, then deliver it in the opening seconds. Not a forecast.",
        claimIds: [],
        silence: false,
      };
    },
  });
  assert.equal(llmCalls, 1);
  assert.equal(turn.class, "ask");
  assert.equal(turn.silence, false);
  assert.equal(turn.usedLlm, true);
  assert.doesNotMatch(turn.answer, DOCTOR_LOCKOUT_COPY_RE);
  assert.doesNotMatch(turn.answer, /9\.9|\+18%|predicted lift/i);
  assert.match(turn.answer, /packaging|title-thumbnail|opening seconds/i);
});

test("thin Reach CTR lookup stays silent on numbers while improvement chat does not quote the stored CTR", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: THIN_FACTS });
  const lookup = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "What’s my browse CTR?",
  });
  assert.equal(lookup.silence, true);
  assert.equal(lookup.answer, SILENCE_CTR);
  assert.doesNotMatch(lookup.answer, /9\.9/);

  const ask = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "how should I improve my next video?",
  });
  assert.equal(ask.silence, false);
  assert.equal(ask.class, "ask");
  assert.match(ask.answer, /packaging|retention|thumbnail|title/i);
  assert.doesNotMatch(ask.answer, /9\.9/);
  assert.doesNotMatch(ask.answer, DOCTOR_LOCKOUT_COPY_RE);
});

test("DB16 template reply reads like a friend: no engine guardrails or raw fields", async () => {
  const facts = readChannelFacts(
    "chan-a",
    {
      learningVideoN: 14,
      reachImpressionsShort: 2218,
      browseCtrMedianShort: 11.6,
      searchCtrMedianShort: 0.6,
      browseCtrMedianRegular: 5.1,
      reachImpressionsRegular: 300,
      kindCounts: { regular: 3, short: 11 },
    },
    { holdMedianShort: 49, holdNShort: 5, holdMedianRegular: 38, holdNRegular: 3, holdFormatsMixed: true },
  );
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts });
  const turn = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog: [],
    question: "what should i make",
  });
  assert.equal(turn.class, "ask");
  assert.doesNotMatch(
    turn.answer,
    /not a forecast|audit score|do not|correlation only|not this channel|n=|impressions=|owned reach/i,
  );
  assert.match(turn.answer, /11\.6%/);
  assert.match(turn.answer, /\*\*What I’d try next\*\*/);
  assert.match(turn.answer, /\n- /);
});

test("groundDoctorDraft keeps Markdown lines and drops meta-caveats", () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts: STRONG_FACTS });
  const grounded = groundDoctorDraft(
    {
      answer: "**Quick read**\n\n- Browse CTR is 4.2% (not a forecast).\n- Keep the hook tight.",
      claimIds: ["channel:ctr-median"],
      silence: false,
    },
    bundle,
  );
  assert.ok(grounded);
  assert.equal(grounded.answer, "**Quick read**\n\n- Browse CTR is 4.2%.\n- Keep the hook tight.");
});
