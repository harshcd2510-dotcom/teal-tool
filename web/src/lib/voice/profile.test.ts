import assert from "node:assert/strict";
import test from "node:test";
import {
  applyProfileEdit,
  excerptId,
  measuredProfile,
  measuredSummary,
  mergeLockedProfile,
  parseStoredProfile,
  profileFromModel,
  quotedInSources,
  normalizeForMatch,
  repeatedPhrases,
  sampleSourcesForPrompt,
  voiceProfilePrompt,
  voiceSourceKey,
  voiceStats,
  withoutHiddenExcerpts,
  type VoiceProfile,
  type VoiceSourceText,
} from "./profile.ts";
import { languageLine, pickExcerpts, voicePrompt, withVoiceBlock } from "./prompt-block.ts";
import { parseVoiceText } from "./parse-text.ts";

const ENGLISH_A = `Okay so here's the thing. Most people think budgeting is about spreadsheets. It's not. It's about one honest number.
Let me show you what I mean. I tracked every rupee for ninety days, and the results kind of shocked me.
Here's the thing though: the big leaks were never the big purchases. They were the tiny daily ones.
So what do we do? We cap them. One number, every week. That's it. Simple, right?
And if you slip, you don't quit. You reset on Monday. Here's the thing nobody tells you: consistency beats intensity.`;

const ENGLISH_B = `Okay so here's the thing about saving. You don't need a second job. You need a system.
I tried every app out there. Most of them made it worse, honestly. Too many buttons.
Here's the thing that finally worked for me: one account for bills, one for fun. That's it.
Why does it work? Because you stop deciding every day. Decisions are tiring.
So try it this month. Two accounts. Here's the thing, if it doesn't work, you've lost nothing.`;

const HINGLISH = `Toh bhai log, aaj ki video mein hum baat karenge budget ke baare mein. Dekho, simple hai.
Agar tum har din chai pe paise uda rahe ho, toh mahine ke end mein kuch nahi bachega. Matlab seedhi baat hai.
Main bhi yahi galti karta tha. Phir maine ek kaam kiya, har hafte ek number fix kar diya.
Toh bhai log, try karo aur comment mein batao kya hua. Simple hai, bas consistency chahiye.`;

function source(id: string, text: string, extra: Partial<VoiceSourceText> = {}): VoiceSourceText {
  return { id, filename: `${id}.srt`, format: "srt", text: text.replace(/\s+/g, " "), durationMs: 0, ...extra };
}

test("stats: pace comes from timed captions only; pasted scripts have no clock", () => {
  const words = ENGLISH_A.split(/\s+/).length;
  const timed = voiceStats([source("a", ENGLISH_A, { durationMs: 40_000 })]);
  assert.equal(timed.wordsPerMinute, Math.round(words / (40_000 / 60_000)));
  const pasted = voiceStats([source("a", ENGLISH_A, { format: "text", durationMs: 0 })]);
  assert.equal(pasted.wordsPerMinute, null);
});

test("stats: unpunctuated auto-captions don't produce a fake sentence length", () => {
  const flat = ENGLISH_A.replace(/[.?!:,]/g, "");
  const stats = voiceStats([source("a", flat)]);
  assert.equal(stats.medianSentenceWords, null);
  assert.equal(stats.questionShare, null);
  const punctuated = voiceStats([source("a", ENGLISH_A)]);
  assert.ok(punctuated.medianSentenceWords != null && punctuated.medianSentenceWords < 12);
  assert.ok((punctuated.questionShare ?? 0) > 0);
});

test("stats: Hinglish in Roman letters is recognised, plain English is not", () => {
  const hinglish = measuredProfile([source("h", HINGLISH)]);
  assert.match(hinglish.language, /Hinglish/);
  assert.equal(measuredProfile([source("a", ENGLISH_A)]).language, "English");
  const devanagari = measuredProfile([source("d", "नमस्ते दोस्तों, आज हम बजट के बारे में बात करेंगे। यह बहुत आसान है।")]);
  assert.match(devanagari.language, /Devanagari/);
});

test("repeated phrases: a real catchphrase across videos wins; filler-only grams don't", () => {
  const phrases = repeatedPhrases([source("a", ENGLISH_A), source("b", ENGLISH_B)]);
  assert.ok(phrases.includes("okay so here's the thing") || phrases.includes("here's the thing"), phrases.join(" | "));
  assert.ok(!phrases.some((phrase) => phrase === "it's not" || phrase === "and if you"));
});

test("repeated phrases: one source's phrase doesn't count when there are several sources", () => {
  const phrases = repeatedPhrases([source("a", ENGLISH_A), source("h", HINGLISH)]);
  assert.ok(!phrases.includes("here's the thing"), "phrase only appears in one of two sources");
});

test("measured profile: openings are the creator's real first words, and thin evidence says so", () => {
  const profile = measuredProfile([source("a", ENGLISH_A)]);
  assert.equal(profile.basis, "measured");
  assert.equal(profile.thin, true);
  assert.equal(profile.excerpts[0]?.kind, "opening");
  assert.ok(ENGLISH_A.replace(/\s+/g, " ").startsWith(profile.excerpts[0]!.text.replace(/…$/, "").trim()));
});

test("model profile: quotes not in the samples are thrown away, verbatim ones kept", () => {
  const sources = [source("a", ENGLISH_A), source("b", ENGLISH_B)];
  const profile = profileFromModel(
    {
      summary: "You talk like a friend who has done the maths.",
      signaturePhrases: ["Here's the thing", "Let's dive in", "That's it."],
      excerpts: [
        { kind: "opening", text: "okay so here's the thing most people think budgeting is about spreadsheets it's not" },
        { kind: "explaining", text: "Budgeting is a journey of empowerment that unlocks your financial potential for good." },
        { kind: "closing", text: "So try it this month. Two accounts. Here's the thing, if it doesn't work, you've lost nothing." },
      ],
      suggestions: { "creative_script.humour": "Light", "creative_voice.energy": "Very high" },
    },
    sources,
  );
  assert.equal(profile.basis, "model");
  assert.deepEqual(profile.signaturePhrases, ["Here's the thing", "That's it"], "trailing punctuation is not part of a phrase");
  assert.deepEqual(
    profile.excerpts.map((row) => row.kind),
    ["opening", "closing"],
  );
  assert.equal(profile.suggestions["creative_script.humour"], "Light");
  assert.equal(profile.suggestions["creative_voice.energy"], undefined, "not one of the card's options");
});

test("model profile: counted fields beat the model's impression", () => {
  const sources = [source("a", ENGLISH_A), source("b", ENGLISH_B)];
  const measured = measuredProfile(sources);
  const profile = profileFromModel({ suggestions: { "creative_script.sentence_length": "Long" } }, sources, measured);
  assert.equal(profile.suggestions["creative_script.sentence_length"], measured.suggestions["creative_script.sentence_length"]);
  assert.equal(profile.suggestions["creative_script.sentence_length"], "Short");
});

test("model profile: an empty answer falls back to measured values, with an opening kept", () => {
  const sources = [source("a", ENGLISH_A)];
  const profile = profileFromModel({}, sources);
  assert.equal(profile.language, "English");
  assert.equal(profile.excerpts[0]?.kind, "opening");
});

test("verbatim check ignores case, punctuation and curly quotes but not paraphrase", () => {
  const normalized = [normalizeForMatch("Here’s the thing: it's NOT about apps.")];
  assert.equal(quotedInSources("here's the thing it's not about apps", normalized), true);
  assert.equal(quotedInSources("here is the thing", normalized), false);
  assert.equal(quotedInSources("thing", [normalizeForMatch("something")]), false, "whole words only");
});

test("creator edits lock a field through rebuilds; unlocked fields refresh", () => {
  const sources = [source("a", ENGLISH_A)];
  const previous = applyProfileEdit(profileFromModel({ tone: "Calm" }, sources), "tone", "Blunt and warm");
  const next = profileFromModel({ tone: "Hyped", humour: "Dry" }, sources);
  const merged = mergeLockedProfile(next, previous, ["tone", "not-a-key"]);
  assert.equal(merged.tone, "Blunt and warm");
  assert.equal(merged.humour, "Dry");
});

test("list edits: one item per line, commas split a single line, dedupe", () => {
  const base = measuredProfile([source("a", ENGLISH_A)]);
  assert.deepEqual(applyProfileEdit(base, "avoid", "moreover\nlong lists\nmoreover").avoid, ["moreover", "long lists"]);
  assert.deepEqual(applyProfileEdit(base, "avoid", "moreover, long lists").avoid, ["moreover", "long lists"]);
  // The panel sends one phrase per line; a phrase with a comma in it must survive an edit.
  assert.deepEqual(applyProfileEdit(base, "signaturePhrases", "Dekho, simple hai\nToh bhai log").signaturePhrases, [
    "Dekho, simple hai",
    "Toh bhai log",
  ]);
});

test("hidden excerpts stay hidden", () => {
  const profile = measuredProfile([source("a", ENGLISH_A), source("b", ENGLISH_B)]);
  const first = profile.excerpts[0]!;
  const hidden = withoutHiddenExcerpts(profile, [excerptId(first.text)]);
  assert.ok(!hidden.excerpts.some((row) => row.text === first.text));
  assert.equal(hidden.excerpts.length, profile.excerpts.length - 1);
});

test("source key changes when evidence changes, not when order does", () => {
  assert.equal(voiceSourceKey([{ id: "a" }, { id: "b" }]), voiceSourceKey([{ id: "b" }, { id: "a" }]));
  assert.notEqual(voiceSourceKey([{ id: "a" }]), voiceSourceKey([{ id: "a" }, { id: "b" }]));
  assert.equal(voiceSourceKey([]), "");
});

test("prompt samples stay inside the budget and cover every source", () => {
  const long = Array.from({ length: 400 }, () => ENGLISH_A).join(" ");
  const text = sampleSourcesForPrompt([source("a", long), source("b", ENGLISH_B)], 6000);
  assert.ok(text.length < 6400, String(text.length));
  assert.match(text, /### Source 1/);
  assert.match(text, /### Source 2/);
  assert.match(text, /\[…\]/);
});

test("stored profiles round-trip; foreign JSON is refused", () => {
  const profile = measuredProfile([source("a", ENGLISH_A)]);
  assert.deepEqual(parseStoredProfile(JSON.parse(JSON.stringify(profile))), profile);
  assert.equal(parseStoredProfile({ version: 99 }), null);
  assert.equal(parseStoredProfile(null), null);
});

test("voice prompt: language first, phrases used sparingly, real excerpts, no copying content", () => {
  const sources = [source("h", HINGLISH), source("h2", HINGLISH.replace("chai", "coffee"))];
  const profile = profileFromModel(
    {
      language: "Hinglish: Hindi grammar, English nouns, Roman letters",
      addressesViewer: "bhai log",
      signaturePhrases: ["Toh bhai log", "Simple hai"],
      excerpts: [{ kind: "opening", text: "Toh bhai log, aaj ki video mein hum baat karenge budget ke baare mein. Dekho, simple hai." }],
    },
    sources,
  );
  const prompt = voicePrompt(profile);
  assert.ok(prompt);
  const block = prompt.block;
  assert.match(block, /^CREATOR VOICE/);
  assert.match(block, /Language: Hinglish: Hindi grammar, English nouns, Roman letters\./);
  assert.match(block, /Keep their mix/);
  assert.ok(block.indexOf("Language:") < block.indexOf("How they talk:"), "language comes before the traits");
  assert.match(block, /"Toh bhai log", "Simple hai"/);
  assert.match(block, /at most one in a short piece/);
  assert.match(block, /\[opening\] "Toh bhai log, aaj ki video/);
  assert.match(block, /Never reuse their sentences, stories, examples or jokes/);
  // What it must never override.
  assert.match(block, /never overrides: the facts rules/i);
  assert.match(block, /creator's own notes for this video/);
  assert.deepEqual(prompt.keepPhrases, ["Toh bhai log", "Simple hai"]);
  assert.equal(voicePrompt(null), null);
});

test("language line: the counted script settles Roman vs Devanagari unless the description names one", () => {
  const stats = (devanagariShare: number, romanHindiShare: number) =>
    ({ words: 900, wordsPerMinute: null, medianSentenceWords: 8, questionShare: 5, firstPersonShare: 3, devanagariShare, romanHindiShare }) as VoiceProfile["stats"];
  assert.match(languageLine({ language: "Hinglish", stats: stats(0, 30) }), /Roman letters, as they do, never in Devanagari/);
  assert.match(languageLine({ language: "Hindi", stats: stats(80, 0) }), /in Devanagari, as they do/);
  assert.doesNotMatch(languageLine({ language: "Hindi in Devanagari", stats: stats(0, 30) }), /Roman/, "the creator's words win");
  const english = languageLine({ language: "English", stats: stats(0, 0) });
  assert.equal(english, "Language: English.");
  assert.equal(languageLine({ language: "", stats: stats(0, 0) }), "");
});

test("voice prompt: thin profiles are followed lightly", () => {
  const profile = measuredProfile([source("a", ENGLISH_A)]);
  const prompt = voicePrompt(profile);
  assert.match(prompt!.block, /small sample\. Apply it lightly/);
  assert.doesNotMatch(prompt!.block, /In short/, "the counted summary only repeats the lines below it");
  const edited = voicePrompt(applyProfileEdit(profile, "summary", "You sound like a mate explaining over coffee."));
  assert.match(edited!.block, /In short \(addressed to the creator\): You sound like a mate/);
});

test("excerpt pick: opening first, then variety", () => {
  const picked = pickExcerpts(
    [
      { kind: "explaining", text: "e1" },
      { kind: "explaining", text: "e2" },
      { kind: "closing", text: "c1" },
      { kind: "opening", text: "o1" },
    ],
    3,
  );
  assert.deepEqual(picked.map((row) => row.text), ["o1", "e1", "c1"]);
});

test("withVoiceBlock leaves a prompt alone without a voice", () => {
  assert.equal(withVoiceBlock("system", null), "system");
  assert.equal(withVoiceBlock("system", { block: "VOICE" }), "system\n\nVOICE");
});

test("verbatim check: Devanagari vowel signs are part of the word, not punctuation", () => {
  assert.equal(normalizeForMatch("नमस्ते दोस्तों, आज हम बजट।"), "नमस्ते दोस्तों आज हम बजट");
  const stats = voiceStats([source("d", "नमस्ते दोस्तों, आज हम बजट के बारे में बात करेंगे।")]);
  assert.equal(stats.words, 10);
  assert.equal(quotedInSources("दोस्तों आज", [normalizeForMatch("नमस्ते दोस्तों, आज हम")]), true);
  assert.equal(quotedInSources("दोस", [normalizeForMatch("नमस्ते दोस्तों, आज हम")]), false, "half a word is not a quote");
});

test("repeated phrases on Hinglish: the catchphrase, not grammar pairs or shifted windows", () => {
  const second = `Toh bhai log, saving ke liye second job nahi chahiye. Dekho, simple hai. Main bhi pehle app use karta tha. Toh bhai log, ek account bills ke liye. Simple hai. Comment mein batao.`;
  const third = `Toh bhai log, aaj ek simple trick. Simple hai. Main bhi pehle har din decide karta tha. Toh bhai log, comment mein batao aapka number kya hai.`;
  const phrases = repeatedPhrases([source("a", HINGLISH), source("b", second), source("c", third)]);
  assert.equal(phrases[0], "toh bhai log", phrases.join(" | "));
  assert.ok(phrases.includes("simple hai"), phrases.join(" | "));
  assert.ok(!phrases.includes("main bhi"), "grammar words alone are not a voice");
  assert.ok(!phrases.includes("bhai log"), "the full form they say wins over its middle");
  assert.ok(!phrases.some((phrase) => phrase.startsWith("bhai log ")), "no shifted window of the same phrase");
});

test("repeated phrases: a sentence repeated word for word is not cut into windows", () => {
  const same = `I tracked every rupee for ninety days and it changed how I spend. ${ENGLISH_B}`;
  const phrases = repeatedPhrases([source("a", same), source("b", same.replace("Okay so", "Right, so"))]);
  assert.ok(!phrases.some((phrase) => /^every rupee|rupee for ninety$/.test(phrase)), phrases.join(" | "));
});

test("measured passages: whole sentences, no sponsor reads, and how they explain from the middle", () => {
  const sponsored = `This video is sponsored by Acme, use code RIYA for ten percent off. ${ENGLISH_A}`;
  const profile = measuredProfile([source("a", sponsored), source("b", ENGLISH_B)]);
  const [opening, explaining] = profile.excerpts;
  assert.equal(opening.kind, "opening");
  assert.match(opening.text, /^Okay so here's the thing\./, "the sponsor line is skipped");
  assert.match(opening.text, /[.?!]$/, "ends on a sentence, not mid-thought");
  assert.equal(explaining?.kind, "explaining");
  assert.ok(ENGLISH_B.replace(/\s+/g, " ").includes(explaining!.text), "a real passage from the other sample");
  assert.ok(!ENGLISH_B.replace(/\s+/g, " ").startsWith(explaining!.text), "from the middle, not the intro");
});

test("measured passages: unpunctuated auto-captions are marked where they are cut", () => {
  const flat = Array.from({ length: 4 }, () => ENGLISH_A).join(" ").replace(/[.?!:,]/g, "").toLowerCase();
  const profile = measuredProfile([source("a", flat)]);
  assert.equal(profile.excerpts[0].kind, "opening");
  assert.match(profile.excerpts[0].text, /^okay so here's the thing.*…$/);
  assert.match(profile.excerpts[1].text, /^….*…$/);
  assert.equal(quotedInSources(profile.excerpts[1].text, [normalizeForMatch(flat)]), true);
});

test("measured summary: plain words a creator recognises, no counting jargon", () => {
  const summary = measuredSummary(voiceStats([source("h", HINGLISH, { durationMs: 60_000 }), source("h2", HINGLISH)]));
  assert.match(summary, /^You speak Hinglish, Hindi and English mixed in Roman letters, in short sentences of about \d+ words/);
  assert.match(summary, /words a minute\.$/);
  assert.doesNotMatch(summary, /measured|basis|evidence/i);
  assert.equal(measuredSummary(voiceStats([source("a", ENGLISH_A.replace(/[.?!:,]/g, ""))])), "You speak English.");
});

test("model profile: a 'signature' phrase said once is a line, not a voice", () => {
  const sources = [source("a", ENGLISH_A), source("b", ENGLISH_B)];
  const profile = profileFromModel({ signaturePhrases: ["Here's the thing", "Decisions are tiring", "Simple, right?"] }, sources);
  assert.deepEqual(profile.signaturePhrases, ["Here's the thing"]);
});

test("model profile: placeholders, sponsor reads and nested excerpts are dropped; added punctuation is fine", () => {
  const flat = `${ENGLISH_A} This video is sponsored by Acme so use code RIYA for ten percent off your first order today`
    .replace(/[.?!:,]/g, "")
    .toLowerCase();
  const sources = [source("a", flat), source("b", ENGLISH_B)];
  const profile = profileFromModel(
    {
      humour: "Unclear",
      tone: "N/A",
      openings: "States the problem in one line.",
      avoid: ["Not enough samples", "Formal words like moreover"],
      excerpts: [
        { kind: "opening", text: "Okay, so here's the thing. Most people think budgeting is about spreadsheets. It's not. It's about one honest number." },
        { kind: "opening", text: "Most people think budgeting is about spreadsheets. It's not. It's about one honest number." },
        { kind: "closing", text: "This video is sponsored by Acme, so use code RIYA for ten percent off your first order today." },
      ],
    },
    sources,
  );
  assert.equal(profile.humour, "");
  assert.equal(profile.tone, "");
  assert.equal(profile.openings, "States the problem in one line.");
  assert.deepEqual(profile.avoid, ["Formal words like moreover"]);
  assert.deepEqual(
    profile.excerpts.map((row) => row.text),
    ["Okay, so here's the thing. Most people think budgeting is about spreadsheets. It's not. It's about one honest number."],
    "punctuation added to auto-captions passes; the nested copy and the sponsor read do not",
  );
});

test("profile prompt: describes how, not what; exact quotes; samples cut on whole words", () => {
  const long = Array.from({ length: 60 }, () => ENGLISH_A).join(" ");
  const flat = long.replace(/[.?!:,]/g, "");
  const sources = [source("a", long, { format: "text" }), source("b", flat)];
  const { system, user } = voiceProfilePrompt(sources, voiceStats(sources));
  assert.match(system, /Describe HOW they talk, never WHAT the videos are about/);
  assert.match(system, /"explaining"/);
  assert.match(system, /Copy the words exactly and in order/);
  assert.match(system, /you may add punctuation and capital letters/);
  assert.match(user, /Source 1 \(script the creator wrote\)/);
  assert.match(user, /Source 2 \(auto-captions of a published video, no punctuation\)/);
  // Every cut lands between words: each piece is itself a verbatim quote of its source.
  for (const [index, part] of user.split(/\n\n/).slice(1).entries()) {
    const body = part.split("\n")[1];
    for (const piece of body.split(" […] ")) {
      assert.equal(quotedInSources(piece, [normalizeForMatch(sources[index].text)]), true, `cut mid-word near: ${piece.slice(0, 30)}`);
    }
  }
});

test("stored profiles from before a field existed read it as empty", () => {
  const profile = measuredProfile([source("a", ENGLISH_A)]);
  const older = JSON.parse(JSON.stringify(profile));
  delete older.explaining;
  assert.equal(parseStoredProfile(older)?.explaining, "");
});

test("pasted scripts: need enough words, refuse HTML, keep the text", () => {
  assert.equal(parseVoiceText("too short").ok, false);
  assert.equal(parseVoiceText(`<html><body>${ENGLISH_A}</body></html>`).ok, false);
  const parsed = parseVoiceText(`${ENGLISH_A}\n\n${ENGLISH_B}`);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.parsed.format, "text");
    assert.equal(parsed.parsed.cues.length, 0);
    assert.match(parsed.parsed.normalizedText, /^Okay so here's the thing/);
  }
});
