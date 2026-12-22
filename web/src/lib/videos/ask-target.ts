export type AskTarget =
  | { kind: "title" }
  | { kind: "hook" }
  | { kind: "section"; idx: number }
  | { kind: "pack" }
  | { kind: "research" }
  | { kind: "edit_plan" }
  | { kind: "kit" }
  | { kind: "thumbnail" };

export type AskTab = "research" | "thumbnail" | "script" | "edit" | "kit" | "rescue" | "workspace" | string;

export type AskTargetContext = {
  tab?: AskTab | null;
  videoKind?: "next" | "rescue" | "partial_tool" | string | null;
  sectionCount?: number;
};

function wantsWholePack(lower: string, numbered: RegExpMatchArray | null): boolean {
  return (
    /\bmake this video\b/.test(lower) ||
    /\b(whole|entire|across).{0,24}\b(pack|video|cut|script)\b/.test(lower) ||
    /\brewrite the (whole |entire )?script\b/.test(lower) ||
    /\b(title|hook|script).{0,20}\band\b.{0,20}\b(title|hook|script|talking)\b/.test(lower) ||
    ((/\bmore technical\b/.test(lower) || /\bless technical\b/.test(lower)) && !numbered)
  );
}

/** Prompt intent without tab locks — used for mismatch guidance. */
export function intentFromPrompt(prompt: string, context: AskTargetContext = {}): AskTarget | null {
  const lower = prompt.trim().toLowerCase();
  if (!lower) return null;
  const maxSection = Math.max(1, Math.min(12, context.sectionCount ?? 8));
  const numbered = lower.match(/section\s*(\d+)/);

  if (wantsWholePack(lower, numbered)) return { kind: "pack" };

  if (numbered) {
    const n = Number(numbered[1]);
    if (n === 0) return { kind: "hook" };
    if (n >= 1 && n <= maxSection) return { kind: "section", idx: n };
  }

  if (/\b(counterpoint|evidence|source|stat|quote|research)\b/.test(lower) && !/\b(hook|script|title)\b/.test(lower)) {
    return { kind: "research" };
  }
  if (/\b(edit plan|b-?roll|easier to shoot|screen recording|capture cue|motion cue)\b/.test(lower) && !/\bscript\b/.test(lower)) {
    return { kind: "edit_plan" };
  }
  if (/\b(seo tags?|description|chapters?|checklist|community post)\b/.test(lower) && !/\bscript\b/.test(lower)) {
    return { kind: "kit" };
  }

  if (/\bhook\b/.test(lower) || /\bintro\b/.test(lower)) return { kind: "hook" };
  if (/\b(clickbait|title|package)\b/.test(lower)) return { kind: "title" };
  if (/\btalking points\b/.test(lower)) return { kind: "section", idx: Math.min(2, maxSection) };
  if (/\bscript\b/.test(lower) && !/\b(title|thumb|clickbait|package)\b/.test(lower)) {
    return { kind: "pack" };
  }
  if (/\bthumb/.test(lower)) return { kind: "thumbnail" };
  return null;
}

export function tabAllowsIntent(tab: string, intent: AskTarget, prompt = ""): boolean {
  void prompt;
  if (tab === "research") return intent.kind === "research";
  if (tab === "edit") return intent.kind === "edit_plan";
  if (tab === "kit") return intent.kind === "kit";
  if (tab === "script") {
    return intent.kind === "hook" || intent.kind === "section" || intent.kind === "pack";
  }
  if (tab === "thumbnail") {
    return intent.kind === "title" || intent.kind === "thumbnail";
  }
  return true;
}

export const ASK_APPLY_STAGES = ["research", "thumbnail", "script", "edit", "kit"] as const;
export type AskApplyStage = (typeof ASK_APPLY_STAGES)[number];

export function isAskApplyStage(value: string): value is AskApplyStage {
  return (ASK_APPLY_STAGES as readonly string[]).includes(value);
}

export function stageForAskTarget(intent: AskTarget): AskApplyStage {
  if (intent.kind === "research") return "research";
  if (intent.kind === "title" || intent.kind === "thumbnail") return "thumbnail";
  if (intent.kind === "edit_plan") return "edit";
  if (intent.kind === "kit") return "kit";
  return "script";
}

export function guidanceFor(intent: AskTarget): string {
  const stage = stageForAskTarget(intent);
  const label = `${stage.charAt(0).toUpperCase()}${stage.slice(1)}`;
  return `Ask Teal can read the whole Video. This would change ${label}.`;
}

/** When a locked tab would swallow a clearly different command, tell the creator to switch. */
export function askScopeGuidance(prompt: string, context: AskTargetContext = {}): string | null {
  const tab = String(context.tab ?? "").toLowerCase();
  const rescue = context.videoKind === "rescue" || tab === "rescue";
  if (rescue) return null;
  if (tab !== "research" && tab !== "edit" && tab !== "kit" && tab !== "thumbnail" && tab !== "script") {
    return null;
  }
  const intent = intentFromPrompt(prompt, context);
  if (!intent) return null;
  if (tabAllowsIntent(tab, intent, prompt)) return null;
  return guidanceFor(intent);
}

export function resolveAskTarget(prompt: string, context: AskTargetContext = {}): AskTarget | null {
  const lower = prompt.trim().toLowerCase();
  if (!lower) return null;
  const tab = String(context.tab ?? "").toLowerCase();
  const rescue = context.videoKind === "rescue" || tab === "rescue";
  const maxSection = Math.max(1, Math.min(12, context.sectionCount ?? 8));

  if (rescue) {
    if (
      /\bmake this video\b/.test(lower) ||
      /\b(whole|entire|across).{0,24}\b(pack|video|cut)\b/.test(lower)
    ) {
      return { kind: "pack" };
    }
    if (/\b(clickbait|title|package|thumb|packaging)\b/.test(lower)) return { kind: "title" };
    return { kind: "title" };
  }

  // Workspace tab is stage-scoped authority: mutate this artifact, not the whole pack.
  if (tab === "research") return { kind: "research" };
  if (tab === "edit") return { kind: "edit_plan" };
  if (tab === "kit") return { kind: "kit" };

  const numbered = lower.match(/section\s*(\d+)/);
  const pack = wantsWholePack(lower, numbered);

  if (tab === "thumbnail") {
    if (/\bscript\b/.test(lower) || /\bhook\b/.test(lower) || /\bintro\b/.test(lower)) return null;
    if (pack) return null;
    if (/\bthumb/.test(lower) && !/\btitle\b/.test(lower)) return { kind: "thumbnail" };
    return { kind: "title" };
  }

  if (pack) return { kind: "pack" };

  if (numbered) {
    const n = Number(numbered[1]);
    if (n === 0) return { kind: "hook" };
    if (n >= 1 && n <= maxSection) return { kind: "section", idx: n };
  }

  if (/\b(counterpoint|evidence|source|stat|quote|research)\b/.test(lower) && !/\b(hook|script|title)\b/.test(lower)) {
    return { kind: "research" };
  }
  if (/\b(edit plan|b-?roll|easier to shoot|screen recording|capture cue|motion cue)\b/.test(lower) && !/\bscript\b/.test(lower)) {
    return { kind: "edit_plan" };
  }
  if (/\b(seo tags?|description|chapters?|checklist|community post)\b/.test(lower) && !/\bscript\b/.test(lower)) {
    return { kind: "kit" };
  }

  if (/\bhook\b/.test(lower) || /\bintro\b/.test(lower)) return { kind: "hook" };
  if (/\b(clickbait|title|package)\b/.test(lower)) return { kind: "title" };
  if (/\btalking points\b/.test(lower)) return { kind: "section", idx: Math.min(2, maxSection) };
  if (tab === "script") return null;
  return null;
}
