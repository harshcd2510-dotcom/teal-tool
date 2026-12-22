import assert from "node:assert/strict";
import test from "node:test";
import { contentFacts, packagingFacts } from "./channel-card.ts";

test("mixed-format packaging silences combined CTR and never dumps JSON", () => {
  const facts = packagingFacts({
    formatsMixed: true,
    reachImpressions: 4400,
    browseCtrMedian: null,
    searchCtrMedian: null,
    browseCtrMedianShort: 11.6,
    browseCtrMedianRegular: 3.1,
    note: "CTR is packaging. Never a forecast.",
  });
  const combined = facts.find((fact) => fact.label === "Browse CTR (combined)");
  assert.match(combined?.value ?? "", /Separated by format/);
  assert.doesNotMatch(JSON.stringify(facts), /browseCtrMedian/);
  assert.ok(facts.some((fact) => fact.label === "Shorts browse CTR" && fact.value === "11.6%"));
  assert.ok(facts.some((fact) => fact.label === "Long-form browse CTR" && fact.value === "3.1%"));
});

test("mixed hold does not invent one retention ladder", () => {
  const facts = contentFacts({
    holdFormatsMixed: true,
    holdMedian: null,
    holdMedianShort: 88,
    holdMedianRegular: 41,
    note: "Retention is content. Shorts and long-form hold are stored separately. Not one ladder.",
  });
  assert.match(facts[0]?.value ?? "", /separately/);
  assert.match(facts.find((fact) => fact.label === "Shorts hold")?.value ?? "", /88/);
});
