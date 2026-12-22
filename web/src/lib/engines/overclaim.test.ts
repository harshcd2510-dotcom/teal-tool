import assert from "node:assert/strict";
import test from "node:test";
import { looksLikeOverclaim, packageCopyIsUnsafe } from "./overclaim.ts";

test("looksLikeOverclaim catches performs-well and comparable-CTR folklore", () => {
  assert.equal(
    looksLikeOverclaim("This matches the channel's stored packaging fact that naming the payoff on Home performs well."),
    true,
  );
  assert.equal(
    looksLikeOverclaim("It aligns with the channel's search CTR being comparable to browse."),
    true,
  );
  assert.equal(
    looksLikeOverclaim("This channel's Shorts catalog shows strong browse appeal, so a curiosity-driven title should fit."),
    true,
  );
  assert.equal(
    looksLikeOverclaim("Cite this channel's stored browse packaging in words only. Do not say it performs well. Not a CTR forecast."),
    false,
  );
  assert.equal(looksLikeOverclaim("Cite Reach in words. CTR is packaging. Not a forecast."), false);
  assert.equal(
    looksLikeOverclaim(
      "It leans on the channel's strong Shorts hold (91% on a similar lesson) as evidence that the audience responds to direct, solution-oriented content, though correlation only.",
    ),
    true,
  );
});

test("FOLK3 packageCopyIsUnsafe refuses folklore LLM why and keeps honest templates", () => {
  assert.equal(
    packageCopyIsUnsafe([
      { title: "Stop repeating the same chess blunder", why: "This channel's Shorts catalog shows strong browse appeal." },
      { title: "How to stop repeating chess blunders", why: "Search CTR is comparable to browse on this catalog." },
      { title: "If you already tried this", why: "Naming the payoff performs well here." },
    ]),
    true,
  );
  assert.equal(
    packageCopyIsUnsafe([
      {
        title: "Stop repeating the same chess blunder — the result first",
        why: "Cite this channel's stored browse packaging in words only. Do not say it performs well. Not a CTR forecast. graphic-only until 3 face refs (currently 0). Do not invent thumbnails.",
      },
      {
        title: "How stop repeating the same chess blunder actually works",
        why: "Search-shaped: names the method people already hunt. Priors in words, never a predicted CTR, never 'comparable to browse'.",
      },
      {
        title: "If you already tried stop repeating the same chess blunder",
        why: "For people who already tried this. Retention is content; the title only names the miss.",
      },
    ]),
    false,
  );
});
