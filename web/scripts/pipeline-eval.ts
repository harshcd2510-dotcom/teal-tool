/**
 * Whole-pipeline eval: one real Produce pack (Research → Titles → Thumbnails → Script → B-roll → Kit)
 * for one topic, one model call at a time, with what the quality pass did at each stage.
 *
 *   npm run eval:pipeline -- "cold showers for 30 days"            # generic creator
 *   npm run eval:pipeline -- "cold showers for 30 days" --hinglish # Hinglish fitness creator
 *
 * Needs a model key and Postgres (the spend ledger). Prints the pack and, per stage, whether the
 * creator would have got Teal's work or a template, and which quality issues are left.
 */
import { brollEngine } from "../src/lib/engines/broll.ts";
import { kitEngine } from "../src/lib/engines/kit.ts";
import { packageEngine, retitleAroundThumbnails } from "../src/lib/engines/package.ts";
import { creatorBrief } from "../src/lib/engines/prompt.ts";
import { kitIssues, packageIssues, scriptIssues, thumbnailIssues, titleRepeatIssues } from "../src/lib/engines/quality-checks.ts";
import { researchDigest, researchEngine } from "../src/lib/engines/research.ts";
import { scriptEngine } from "../src/lib/engines/script.ts";
import { scriptShapeFor } from "../src/lib/engines/script-shape.ts";
import { thumbnailEngine } from "../src/lib/engines/thumbnail.ts";
import type { EngineContext } from "../src/lib/engines/types.ts";
import { llmConfigured } from "../src/lib/llm/routes.ts";
import { summarizeQuality, withQualityLog } from "../src/lib/llm/quality-log.ts";
import { buildResearchPack, buildVideoContract } from "../src/lib/videos/package-builders.ts";

const args = process.argv.slice(2);
const topic = args.filter((arg) => !arg.startsWith("--")).join(" ").trim() || "Why most beginners quit the gym in the first month";
const hinglish = args.includes("--hinglish");

if (!llmConfigured()) {
  console.error("No model key is set: every stage would be a template. Set DEEPSEEK_API_KEY or another provider key.");
  process.exit(1);
}

const ctx: EngineContext = {
  topic,
  kind: "next",
  brain: { packaging: {}, content: {}, structure: {}, creator: {}, ready: false },
  identity: {
    refs: [],
    cards: hinglish
      ? [
          { card: "channel", key: "niche", value: "Gym and fitness for Indian college students and young professionals", provenance: "creator_set", locked: false },
          { card: "creator", key: "audience", value: "18-28, beginners, budget-conscious, Hindi-English speakers", provenance: "creator_set", locked: false },
        ]
      : [],
  },
  voice: hinglish
    ? {
        block:
          "CREATOR VOICE\nLanguage: Hinglish. Write Hindi words in Roman letters, as they do, never in Devanagari. Keep their mix.\nHow they talk:\n- Tone: big-brother energy, direct, a little teasing.\n- To the viewer: calls them 'bhai'.",
        keepPhrases: ["bhai"],
        copy: "CREATOR LANGUAGE: titles, thumbnail text, descriptions and tags are read by this creator's audience, so write them in the creator's language, the way their own titles read. Language: Hinglish. Write Hindi words in Roman letters, as they do, never in Devanagari. Their tone: big-brother energy, direct.",
      }
    : null,
  format: "long",
  targetLengthKey: "l8",
  targetWordCount: 1200,
  durationHint: "about 8 minutes",
  tier: "instant",
};

function show(title: string, value: unknown) {
  console.log(`\n=== ${title} ===`);
  console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
}

async function stage<T>(name: string, run: () => Promise<T>, issues: (value: T) => string[]): Promise<T> {
  const started = Date.now();
  const { value, events } = await withQualityLog(run);
  const quality = summarizeQuality(events);
  const left = issues(value);
  console.log(
    `\n[${name}] ${quality?.source ?? "no model call"} · ${events.map((event) => event.outcome).join(", ") || "-"} · ${Date.now() - started}ms`,
  );
  if (quality?.notes.length) console.log(`  notes: ${quality.notes.join(" | ")}`);
  console.log(left.length ? `  issues left: ${left.join(" | ")}` : "  issues left: none");
  return value;
}

const contract = buildVideoContract({ topic, format: "long", durationHint: "about 8 minutes", targetWordCount: 1200, channelMemoryOn: false });
const base = buildResearchPack({ topic, contract });
const research = await stage(
  "research",
  () => researchEngine({ base, topic, contextAttachments: [], libraryNotes: [], creator: creatorBrief(ctx), tier: "instant" }),
  () => [],
);
show("research brief", { ...research.brief, keyPoints: research.keyPoints, material: research.usefulMaterial.length, sources: research.sources.length });
const digest = researchDigest(research);
const withResearch = { ...ctx, research: digest };

const drafted = await stage("titles", () => packageEngine(withResearch), (value) => packageIssues(value, topic));
const thumbs = await stage("thumbnails", () => thumbnailEngine({ ...withResearch, packages: drafted }), (value) => thumbnailIssues(value));
show("thumbnails", thumbs.map((thumb) => `${thumb.slot}: [${thumb.textOnThumb}] ${thumb.composition}`).join("\n"));
const packages = await stage(
  "titles vs thumbnail text",
  () => retitleAroundThumbnails(withResearch, drafted, thumbs),
  (value) => [...packageIssues(value, topic), ...titleRepeatIssues(value, thumbs)],
);
show("titles", packages.map((pkg) => `${pkg.slot} ${pkg.job}${pkg.recommended ? " *" : ""}: ${pkg.title}`).join("\n"));

const selected = packages.find((pkg) => pkg.recommended) ?? packages[0];
const sections = await stage(
  "script",
  () => scriptEngine({ ...withResearch, selectedPackage: selected }),
  (value) => scriptIssues(value, { targetWordCount: scriptShapeFor(ctx).targetWordCount, research: digest }),
);
show("script", sections.map((row) => `--- ${row.idx} ${row.title} (${row.estS}s)\n${row.fullScript}`).join("\n"));

const moments = await stage(
  "b-roll",
  () => brollEngine({ ...withResearch, selectedPackage: selected, sections }),
  () => [],
);
show("b-roll", moments.map((row) => `${row.sectionIdx} ${row.kind}: ${row.title} — ${row.prompt}`).join("\n"));

const kit = await stage(
  "kit",
  () =>
    kitEngine({
      title: selected?.title ?? topic,
      topic,
      sections,
      includePublishSources: true,
      research: digest,
      promise: research.brief.promise,
      creator: creatorBrief(ctx),
      tier: "instant",
    }),
  (value) => kitIssues(value, selected?.title ?? topic),
);
show("kit", `${kit.description}\n\ntags: ${kit.tags.join(", ")}`);
process.exit(0);
