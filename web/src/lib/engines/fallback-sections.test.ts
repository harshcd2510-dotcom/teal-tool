import assert from "node:assert/strict";
import test from "node:test";
import { formatClock } from "../videos/format.ts";
import { fallbackSections } from "./fallback.ts";
import type { EngineContext } from "./types.ts";

function ctx(partial: Partial<EngineContext>): EngineContext {
  return {
    topic: "How to stop repeating the same chess blunder",
    kind: "next",
    brain: { ready: false, packaging: {}, content: {}, structure: {}, creator: {} },
    identity: { refs: [] },
    ...partial,
  };
}

test("template script startLabels match the running estS total at every length", () => {
  const shapes: Array<Partial<EngineContext>> = [
    { format: "short", targetLengthKey: "s200", targetWordCount: 200 },
    { format: "auto", targetLengthKey: "auto", targetWordCount: null },
    { format: "long", targetLengthKey: "l1000", targetWordCount: 1000 },
    { format: "long", targetLengthKey: "l3000", targetWordCount: 3000 },
  ];
  for (const shape of shapes) {
    const sections = fallbackSections(ctx(shape));
    let cursor = 0;
    sections.forEach((section, i) => {
      assert.equal(section.idx, i);
      assert.equal(section.startLabel, formatClock(cursor), `${shape.targetLengthKey} section ${i}`);
      cursor += section.estS;
    });
  }
});
