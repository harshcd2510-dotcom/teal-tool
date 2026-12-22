import assert from "node:assert/strict";
import test from "node:test";
import { voiceDistance, voiceFingerprint } from "./match.ts";

const REF = "Toh bhai log, simple hai. Har hafte ek number fix karo. Kya hua? Comment mein batao. Main bhi yahi karta hoon. Bas consistency chahiye. Dekho, koi magic nahi hai. Ek number, har hafte. Simple.";
const VOICED = "Toh bhai log, budget fail kyun hota hai? Simple hai. Number vague hai. Har hafte check karo. Main bhi yahi galti karta tha. Bas ek number fix karo. Dekho, magic nahi hai. Try karo.";
const PLAIN = "In today's fast-paced world, it's important to note that budgeting is a journey. Let's delve into why most budgets fail and how you can leverage simple strategies to unlock financial freedom.";

test("Hinglish written in the creator's mix is closer than generic English", () => {
  const ref = voiceFingerprint(REF);
  const voiced = voiceDistance(voiceFingerprint(VOICED, ["toh bhai log"]), ref);
  const plain = voiceDistance(voiceFingerprint(PLAIN), ref);
  assert.ok(voiced < plain, `${voiced} vs ${plain}`);
});

test("phrase hits count whole phrases only", () => {
  assert.equal(voiceFingerprint("Toh bhai log, chalo.", ["toh bhai log", "simple hai"]).phraseHits, 1);
  assert.equal(voiceFingerprint("bhai logic", ["bhai log"]).phraseHits, 0);
});

test("identical text has zero distance", () => {
  assert.equal(voiceDistance(voiceFingerprint(REF), voiceFingerprint(REF)), 0);
});
