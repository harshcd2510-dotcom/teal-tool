export type ScriptShape = {
  sectionCount: number;
  hookMinS: number;
  hookMaxS: number;
  targetWordCount: number | null;
  format: "long" | "short" | "auto";
  density: "short" | "standard" | "deep" | "feature";
  instruction: string;
};

export function scriptShapeFor(input: {
  format?: "long" | "short" | "auto" | null;
  targetWordCount?: number | null;
  targetLengthKey?: string | null;
  durationHint?: string | null;
}): ScriptShape {
  const key = String(input.targetLengthKey ?? "auto");
  const words = typeof input.targetWordCount === "number" && input.targetWordCount > 0 ? input.targetWordCount : null;
  const format: ScriptShape["format"] =
    input.format === "short" || input.format === "long" || input.format === "auto"
      ? input.format
      : key.startsWith("s")
        ? "short"
        : key.startsWith("l")
          ? "long"
          : "auto";
  const isShort = format === "short" || Boolean(key.startsWith("s")) || (words != null && words <= 300);

  if (isShort) {
    const sectionCount = words != null && words <= 130 ? 1 : 2;
    return {
      sectionCount,
      hookMinS: 8,
      hookMaxS: 20,
      targetWordCount: words ?? 130,
      format: "short",
      density: "short",
      instruction:
        "SHORT-FORM: write 1–2 spoken beats only (Hook + Payoff). Total spoken words must fit ~60s at 150 wpm. No B-roll, camera, or edit instructions in the script. 9:16 framing may be mentioned only in visualCue.",
    };
  }

  if (words != null && words >= 2500) {
    return {
      sectionCount: 7,
      hookMinS: 20,
      hookMaxS: 30,
      targetWordCount: words,
      format: "long",
      density: "feature",
      instruction:
        "FEATURE / DEEP: write 7 comprehensive spoken sections. Aim near the target word count. Talking points stay spoken-only — never camera or B-roll direction in fullScript.",
    };
  }
  if (words != null && words >= 1500) {
    return {
      sectionCount: 6,
      hookMinS: 20,
      hookMaxS: 30,
      targetWordCount: words,
      format: "long",
      density: "deep",
      instruction:
        "DEEP: write 6 spoken sections matching ~the target word count. Keep beats distinct. Script is spoken A-roll only.",
    };
  }
  if (words != null && words >= 1000) {
    return {
      sectionCount: 5,
      hookMinS: 20,
      hookMaxS: 30,
      targetWordCount: words,
      format: "long",
      density: "standard",
      instruction:
        "STANDARD: write 5 spoken sections. Hook 20–30s. Later sections carry the walkthrough. Spoken content only.",
    };
  }

  return {
    sectionCount: 4,
    hookMinS: 20,
    hookMaxS: 30,
    targetWordCount: words,
    format: format === "long" ? "long" : "auto",
    density: "standard",
    instruction:
      "STANDARD: write FOUR spoken sections (idx 0–3). idx 0 is a 20–30s hook. Later sections include talkingPoints + fullScript. Spoken A-roll only.",
  };
}
