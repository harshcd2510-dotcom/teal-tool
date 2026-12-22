import { fallbackPackages } from "./fallback";
import { looksLikeOverclaim, packageCopyIsUnsafe } from "./overclaim";
import { engineUserPayload, normalizeTopic } from "./prompt";
import { improveUserPrompt, llmJson, looksLikeMayaBoilerplate, packagesResultSchema, stripForecastLanguage } from "./schema";
import { packageIssues, titleRepeatIssues, titlesRepeatingThumbText, type ThumbCopy } from "./quality-checks";
import { completeJson } from "@/lib/llm";
import { UsageLimitError } from "@/lib/metering/errors";
import { noteQuality } from "@/lib/llm/quality-log";
import type { EngineContext, PackageDraft } from "./types";

const SYSTEM = `You are the packaging engine for a channel-aware YouTube production tool (Teal Tool).
Write THREE finished title packages for THIS topic only.
Rules:
- JSON shape: { "packages": [ { "slot", "job", "title", "why", "recommended" } ] }
- slots must be a, b, and c (one each)
- jobs must be browse, search, and returning (one each)
- exactly one recommended: true
- When RESEARCH is given, every title sells its promise and angle, so the title, thumbnail and script agree. Titles read like a person wrote them: specific, concrete, under 70 characters.
- titles must be about THIS topic. No fake workflow about handoffs, "the board", or building a generic system unless that is the topic.
- why may cite Channel Brain priors in words. NEVER a numeric CTR forecast, predicted lift, or "+18%".
- Do not say a package "performs well", "outperforms", or that browse and search CTR are comparable unless the intelligence claims explicitly state both numbers.
- Do not invent high-intent keyword SEO folklore.
- Do not cite hold, AVP, retention, or a verified content lesson as a reason a title will work. CTR is packaging. Retention is content.
- Never put a hold percentage in title or why. Do not restate lesson text in why.
- If kind is rescue: new packages for an existing published video, not a next explainer.
- Do not invent thumbnails. You may mention graphic-only until 3 face refs.
- CTR is packaging. Retention is content. Do not forecast either.
- When CREATOR LANGUAGE is given, write the titles in that language, the way the creator's own titles read.
- The three titles must be genuinely different angles, not one title reworded three times.`;

export function sanitizePackages(packages: PackageDraft[], topic: string): PackageDraft[] | null {
  const next = packages.map((item) => ({
    ...item,
    title: item.title.trim(),
    why: stripForecastLanguage(item.why),
  }));
  const joined = next.map((item) => `${item.title} ${item.why}`).join("\n");
  if (looksLikeMayaBoilerplate(joined, topic)) return null;
  if (packageCopyIsUnsafe(next)) return null;
  return next;
}

function safePackagingWhy(job: PackageDraft["job"]): string {
  if (job === "browse") {
    return "Names the payoff on Home. Cite packaging craft in words. Not a CTR forecast.";
  }
  if (job === "search") {
    return "Search-shaped: names the method people already hunt. Priors in words only.";
  }
  return "For people who already tried this. Retention is content; the title only names the miss.";
}

/** Keep LLM titles when only `why` is folklore. Full template fallback is last resort. */
export function repairPackageWhys(packages: PackageDraft[], topic: string): PackageDraft[] | null {
  const repaired = packages.map((item) => {
    const title = item.title.trim();
    if (!title || looksLikeOverclaim(title) || looksLikeMayaBoilerplate(title, topic)) return item;
    const why = stripForecastLanguage(item.why);
    if (packageCopyIsUnsafe([{ title, why }]) || looksLikeOverclaim(`${title} ${why}`)) {
      return { ...item, title, why: safePackagingWhy(item.job) };
    }
    return { ...item, title, why };
  });
  return sanitizePackages(repaired, topic);
}

export async function packageEngine(ctx: EngineContext): Promise<PackageDraft[]> {
  const fallback = fallbackPackages(ctx);
  const llm = await llmJson(
    {
      system: SYSTEM,
      user: engineUserPayload(ctx, "package"),
      schemaName: "packagesResult",
      task: "package",
      tier: ctx.tier,
      check: (value) => packageIssues(value.packages, normalizeTopic(ctx.topic)),
    },
    packagesResultSchema,
  );
  if (!llm) return sanitizePackages(fallback, normalizeTopic(ctx.topic)) ?? fallback;
  const topic = normalizeTopic(ctx.topic);
  const kept = sanitizePackages(llm.packages, topic) ?? repairPackageWhys(llm.packages, topic);
  if (kept) return kept;
  noteQuality({ task: "package", schemaName: "packagesResult", outcome: "template", issues: ["titles failed the safety filter"] });
  return fallback;
}

/**
 * Titles are written before the thumbnail text, so only now can Teal see a title that repeats the
 * words on its thumbnail. When two or more do, one call rewrites those titles (never the thumbnail
 * text, which the image is built around). The rewrite is kept only if it clears the repeats without
 * new title problems; otherwise the first titles stand. No image is involved: this is text only.
 */
export async function retitleAroundThumbnails(
  ctx: EngineContext,
  packages: PackageDraft[],
  thumbs: ThumbCopy[],
): Promise<PackageDraft[]> {
  const issues = titleRepeatIssues(packages, thumbs);
  if (issues.length === 0) return packages;
  const topic = normalizeTopic(ctx.topic);
  const thumbLines = thumbs.map((thumb) => `- slot ${thumb.slot}: "${thumb.textOnThumb}"`).join("\n");
  const user = `${engineUserPayload(ctx, "package")}\n\nTHUMBNAIL TEXT (fixed; the image is built around it, do not change it):\n${thumbLines}`;
  const flagged = new Set(titlesRepeatingThumbText(packages, thumbs));
  try {
    const raw = await completeJson<unknown>({
      system: SYSTEM,
      user: improveUserPrompt(user, { packages }, issues),
      schemaName: "packagesResult",
      task: "package",
      tier: ctx.tier,
      accept: (value) => packagesResultSchema.safeParse(value).success,
    });
    const parsed = packagesResultSchema.safeParse(raw);
    if (parsed.success) {
      // Only the flagged titles change; every other field and title stays as it was.
      const bySlot = new Map(parsed.data.packages.map((item) => [item.slot, item.title.trim()]));
      const next = packages.map((item) =>
        flagged.has(item.slot) && bySlot.get(item.slot) ? { ...item, title: bySlot.get(item.slot)! } : item,
      );
      const safe = sanitizePackages(next, topic);
      if (
        safe &&
        titleRepeatIssues(safe, thumbs).length === 0 &&
        packageIssues(safe, topic).length <= packageIssues(packages, topic).length
      ) {
        noteQuality({ task: "package", schemaName: "packagesResult", outcome: "improved", issues });
        return safe;
      }
    }
  } catch (error) {
    if (error instanceof UsageLimitError) throw error;
  }
  noteQuality({ task: "package", schemaName: "packagesResult", outcome: "kept_with_issues", issues });
  return packages;
}
