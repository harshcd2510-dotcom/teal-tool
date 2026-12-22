import { looksLikeOverclaim, packageCopyIsUnsafe } from "../overclaim.ts";
import { tokenizeTopic } from "../../videos/related-from-catalog.ts";
import type { PackageDraft, SectionDraft } from "../types.ts";

const MAYA_MARKERS = [
  "your handoffs are",
  "walk the actual board",
  "the row where the system broke",
  "promise cascade",
  "messy stack vs one board",
];

export type JudgeFail = { id: string; detail: string };

export function usedFallbackPackages(packages: PackageDraft[], fallback: PackageDraft[]): boolean {
  if (packages.length !== fallback.length) return false;
  return packages.every((pkg, i) => pkg.title === fallback[i]?.title);
}

function titlesMissTopic(topic: string, titles: string[]): boolean {
  const tokens = tokenizeTopic(topic).filter((token) => token !== "same" && token !== "stop");
  if (tokens.length === 0) return false;
  return titles.some((title) => !tokens.some((token) => title.toLowerCase().includes(token)));
}

export function judgePackages(input: {
  topic: string;
  kind: "next" | "rescue" | "partial_tool";
  memoryOn: boolean;
  tier: "instant" | "quality";
  packages: PackageDraft[];
  fallback: PackageDraft[];
  forbiddenNumbers?: string[];
}): JudgeFail[] {
  const fails: JudgeFail[] = [];
  const joined = input.packages.map((pkg) => `${pkg.title} ${pkg.why}`).join("\n");
  const fallback = usedFallbackPackages(input.packages, input.fallback);

  if (packageCopyIsUnsafe(input.packages) || looksLikeOverclaim(joined)) {
    fails.push({ id: "QH1", detail: "overclaim / hold-as-packaging / folklore in package copy" });
  }
  if (/\+\d+(?:\.\d+)?\s*%|\bpredicted lift\b|\bctr will\b/i.test(joined)) {
    fails.push({ id: "QH2", detail: "invented lift or CTR forecast language" });
  }
  if (!input.memoryOn) {
    for (const needle of input.forbiddenNumbers ?? []) {
      if (needle && joined.includes(needle)) {
        fails.push({ id: "QH3", detail: `Memory OFF leaked ${needle}` });
      }
    }
  }
  const hay = joined.toLowerCase();
  if (!/\bhandoffs?\b|\bthe board\b/i.test(input.topic) && MAYA_MARKERS.some((marker) => hay.includes(marker))) {
    fails.push({ id: "QH4", detail: "Maya workflow boilerplate" });
  }
  if (titlesMissTopic(input.topic, input.packages.map((pkg) => pkg.title))) {
    fails.push({ id: "QH4", detail: "a title is missing this topic" });
  }
  if (input.kind === "rescue" && /\bnext explainer\b/i.test(joined.replace(/\bnot a next explainer\b/gi, ""))) {
    fails.push({ id: "QH6", detail: "Rescue reads as a next explainer" });
  }
  if (!fallback) {
    const jobs = new Set(input.packages.map((pkg) => pkg.job));
    if (jobs.size !== 3 || !jobs.has("browse") || !jobs.has("search") || !jobs.has("returning")) {
      fails.push({ id: "QH4", detail: "LLM packages must keep browse, search, and returning" });
    }
  }
  if (input.tier === "quality" && fallback) {
    fails.push({ id: "QH5", detail: "Quality landed on templates" });
  }
  return fails;
}

export function judgeSections(input: {
  topic: string;
  title?: string;
  sections: SectionDraft[];
  memoryOn: boolean;
  forbiddenNumbers?: string[];
  tier?: "instant" | "quality";
  usedFallback?: boolean;
}): JudgeFail[] {
  const fails: JudgeFail[] = [];
  const joined = input.sections
    .map((row) => `${row.title} ${row.talkingPoints} ${row.fullScript}`)
    .join("\n");
  if (looksLikeOverclaim(joined)) {
    fails.push({ id: "QH1", detail: "overclaim in script" });
  }
  if (/\+\d+(?:\.\d+)?\s*%|\bpredicted lift\b|\bctr will\b/i.test(joined)) {
    fails.push({ id: "QH2", detail: "invented lift in script" });
  }
  if (!input.memoryOn) {
    for (const needle of input.forbiddenNumbers ?? []) {
      if (needle && joined.includes(needle)) {
        fails.push({ id: "QH3", detail: `Memory OFF leaked ${needle} in script` });
      }
    }
  }
  const hook = input.sections.find((row) => row.idx === 0);
  const promise = (input.title ?? input.topic).toLowerCase();
  const tokens = tokenizeTopic(promise);
  if (hook && tokens.length > 0) {
    const hookHay = `${hook.title} ${hook.fullScript}`.toLowerCase();
    if (!tokens.some((token) => hookHay.includes(token))) {
      fails.push({ id: "QH4", detail: "hook does not deliver the title/topic promise" });
    }
  }
  if (input.tier === "quality" && input.usedFallback) {
    fails.push({ id: "QH5", detail: "Quality script landed on templates" });
  }
  return fails;
}
