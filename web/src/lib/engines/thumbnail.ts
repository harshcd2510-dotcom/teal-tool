import { fallbackPackages } from "./fallback";
import { looksLikeOverclaim } from "./overclaim";
import { engineUserPayload, identityNote } from "./prompt";
import { llmJson, looksLikeMayaBoilerplate, stripForecastLanguage, thumbnailsResultSchema } from "./schema";
import type { EngineContext, PackageDraft, ThumbnailDraft } from "./types";
import { selectedImageRenderer } from "@/lib/renderers/image-support";
import { noteQuality } from "@/lib/llm/quality-log";
import { thumbnailIssues } from "./quality-checks";

const SYSTEM = `You are the thumbnail engine for a channel-aware YouTube production tool (Teal Tool).
Write THREE thumbnail concepts, one per package slot a/b/c.
Rules:
- JSON shape: { "thumbnails": [ { "slot", "promise", "composition", "textOnThumb", "identity", "genInstructions" } ] }
- slots must be a, b, and c.
- promise: what the image promises at a glance; it must match the package title and the RESEARCH promise.
- composition: one clear focal subject, at most three elements, high contrast, readable at phone size.
- textOnThumb: 2-4 words (under 25 characters) in large type. It ADDS to the title instead of repeating it: the stakes, the surprise, a number from RESEARCH, or the emotion. No sentences, no hashtags, nothing the video does not deliver. Write it the way a top creator would.
- identity is face_ready only if Identity has 3 face refs, else graphic_only.
- genInstructions are for a replaceable image renderer. Do not invent a file.
- NEVER a CTR forecast or predicted lift.
- Do not generate the image. Specs only.
- When CREATOR LANGUAGE is given, textOnThumb is in that language (the words their viewers read).
- The three concepts must look different from each other: different focal subject or framing, not one layout three times.`;

const THUMB_FILLER = new Set(
  "a an the and or but if you your i my me we our it its is are was were be to of in on for with how why what when who this that these those already tried really actually just about isn't aren't don't doesn't can't do does did result first".split(" "),
);

/** Template text: up to three words that carry the topic, never the whole title or filler like "How why the". */
export function shortThumbText(title: string): string {
  const head = title.split(/[:—–|]| - /)[0]?.trim() || title;
  const words = head.split(/\s+/).filter(Boolean);
  const strong = words.filter((word) => !THUMB_FILLER.has(word.toLowerCase().replace(/[^a-z0-9']/g, "")));
  return (strong.length ? strong : words).slice(0, 3).join(" ").slice(0, 24);
}

function fallbackThumbs(ctx: EngineContext, packages: PackageDraft[]): ThumbnailDraft[] {
  const renderer = selectedImageRenderer();
  const identity: ThumbnailDraft["identity"] = ctx.identity.refs.length >= 3 ? "face_ready" : "graphic_only";
  const pkgs = packages.length === 3 ? packages : fallbackPackages(ctx);
  return pkgs.map((item) => ({
    slot: item.slot,
    promise: stripForecastLanguage(item.why) || item.title,
    composition:
      identity === "face_ready"
        ? "Creator three-quarter left third, payoff graphic on the right, 16:9."
        : "Graphic-only 16:9: one object plus short text. No invented face.",
    textOnThumb: shortThumbText(item.title),
    identity,
    refKeys: ctx.identity.refs.map((ref) => ref.r2Key),
    genInstructions: `Render 16:9 for “${item.title}”. ${identityNote(ctx.identity)} Spec only until image generation is enabled.`,
    renderer,
    renderStatus: "deferred",
  }));
}

export async function thumbnailEngine(
  ctx: EngineContext & { packages: PackageDraft[] },
): Promise<ThumbnailDraft[]> {
  const fallback = fallbackThumbs(ctx, ctx.packages);
  const llm = await llmJson(
    {
      system: SYSTEM,
      user: `${engineUserPayload(ctx, "thumbnail")}\nPackages: ${JSON.stringify(ctx.packages)}`,
      schemaName: "thumbnailsResult",
      task: "thumbnail",
      tier: ctx.tier,
      check: (value) => thumbnailIssues(value.thumbnails),
    },
    thumbnailsResultSchema,
  );
  const renderer = selectedImageRenderer();
  const identity: ThumbnailDraft["identity"] = ctx.identity.refs.length >= 3 ? "face_ready" : "graphic_only";
  const drafts: ThumbnailDraft[] = llm
    ? llm.thumbnails.map((item) => ({
        slot: item.slot,
        promise: stripForecastLanguage(item.promise),
        composition: item.composition,
        textOnThumb: item.textOnThumb,
        identity: identity === "graphic_only" ? "graphic_only" : item.identity,
        refKeys: ctx.identity.refs.map((ref) => ref.r2Key),
        genInstructions: item.genInstructions,
        renderer,
        renderStatus: "deferred",
      }))
    : fallback;
  const joined = drafts.map((item) => `${item.promise} ${item.composition} ${item.genInstructions}`).join("\n");
  if (llm && (looksLikeMayaBoilerplate(joined, ctx.topic) || looksLikeOverclaim(joined))) {
    noteQuality({ task: "thumbnail", schemaName: "thumbnailsResult", outcome: "template", issues: ["concepts failed the safety filter"] });
    return fallback;
  }
  return drafts;
}
