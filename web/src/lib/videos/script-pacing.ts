const WORDS_PER_MINUTE = 150;
const HOOK_MIN_S = 15;
const BODY_MIN_S = 8;

export function countSpokenWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function formatStartLabel(totalS: number): string {
  const clamped = Math.max(0, Math.round(totalS));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function estimateSpokenSeconds(text: string, options?: { isHook?: boolean }): number {
  const words = countSpokenWords(text);
  const fromWords = Math.round((words / WORDS_PER_MINUTE) * 60);
  const minS = options?.isHook ? HOOK_MIN_S : BODY_MIN_S;
  return Math.max(minS, fromWords);
}

export type PaceableSection = {
  idx: number;
  title: string;
  startLabel: string;
  estS: number;
  talkingPoints: string;
  fullScript: string;
  visualCue: string;
  locked?: boolean;
};

export function spokenTextForSection(section: { fullScript?: string | null; talkingPoints?: string | null }): string {
  const full = section.fullScript?.trim() ?? "";
  if (full) return full;
  return section.talkingPoints?.trim() ?? "";
}

/** Recalculate estS from spoken words (~150 wpm) and cumulative MM:SS start labels. Locked text is kept; timing still shifts with preceding sections. */
export function recalculateScriptPacing<T extends PaceableSection>(sections: T[]): T[] {
  const ordered = sections.slice().sort((a, b) => a.idx - b.idx);
  let cursor = 0;
  return ordered.map((section) => {
    const estS = estimateSpokenSeconds(spokenTextForSection(section), { isHook: section.idx === 0 });
    const startLabel = formatStartLabel(cursor);
    cursor += estS;
    return { ...section, estS, startLabel };
  });
}
