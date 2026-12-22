import { identityCardsNote } from "../identity/assemble.ts";
import { formatClock } from "../videos/format.ts";
import { boundBrollToSections } from "./broll-bound.ts";
import { clipPhrase, identityNote, normalizeTopic } from "./prompt.ts";
import { stripForecastLanguage } from "./sanitize.ts";
import { scriptShapeFor } from "./script-shape.ts";
import type { BrollDraft, EngineContext, PackageDraft, SectionDraft } from "./types.ts";

function brainNote(ctx: EngineContext, job: PackageDraft["job"]): string {
  const hasChannelIntel = ctx.intelligence?.claims.some((claim) => claim.scope === "channel" && claim.kind !== "unknown");
  if (!ctx.brain.ready || ctx.channelMemoryOn === false || !hasChannelIntel) {
    return "YouTube craft (not this channel's data): title and thumbnail set the promise; the open must deliver it. Not a CTR forecast.";
  }
  if (job === "browse") {
    return "Cite this channel's stored browse packaging in words only. Do not say it performs well. Not a CTR forecast.";
  }
  if (job === "search") {
    return "Search-shaped: names the method people already hunt. Priors in words, never a predicted CTR, never 'comparable to browse'.";
  }
  return "For people who already tried this. Retention is content; the title only names the miss.";
}

function identityTail(ctx: EngineContext): string {
  if (ctx.identity.refs.length >= 3) {
    const cards = identityCardsNote(ctx.identity);
    return cards ? ` ${cards}` : "";
  }
  return ` ${identityNote(ctx.identity)}`;
}

function identityScriptNote(ctx: EngineContext): string {
  const enabled = ctx.identity.enabled;
  if (
    enabled &&
    enabled.global === false &&
    !enabled.creator &&
    !enabled.channel &&
    !enabled.thumb &&
    !enabled.script &&
    !enabled.voice
  ) {
    return "";
  }
  const promise = ctx.identity.cards?.find((card) => card.card === "channel" && card.key === "core_promise");
  const text = typeof promise?.value === "string" ? promise.value.trim() : "";
  return text ? ` Honor the Channel promise: ${text}` : "";
}

function rescue(ctx: EngineContext): boolean {
  return ctx.kind === "rescue";
}

export function fallbackPackages(ctx: EngineContext): PackageDraft[] {
  const topic = normalizeTopic(ctx.topic);
  const tail = identityTail(ctx);
  if (rescue(ctx)) {
    return [
      {
        slot: "a",
        job: "browse",
        title: `I was packaging ${clipPhrase(topic, 48)} wrong`,
        why: stripForecastLanguage(
          `New Home package for a video that already exists — not a next explainer. ${brainNote(ctx, "browse")}${tail}`,
        ),
        recommended: true,
      },
      {
        slot: "b",
        job: "returning",
        title: `${clipPhrase(topic, 42)} after the first publish`,
        why: stripForecastLanguage(
          `For people who already watched the old cut. ${brainNote(ctx, "returning")}`,
        ),
        recommended: false,
      },
      {
        slot: "c",
        job: "search",
        title: `What to change in ${clipPhrase(topic, 44)}`,
        why: stripForecastLanguage(
          `List payoff for someone hunting a fix, not a system-building tutorial. ${brainNote(ctx, "search")}`,
        ),
        recommended: false,
      },
    ];
  }

  return [
    {
      slot: "a",
      job: "browse",
      title: `${clipPhrase(topic, 52)} — the result first`,
      why: stripForecastLanguage(`Pays off ${topic} on Home. ${brainNote(ctx, "browse")}${tail}`),
      recommended: true,
    },
    {
      slot: "b",
      job: "returning",
      title: `If you already tried ${clipPhrase(topic, 44)}`,
      why: stripForecastLanguage(`Names the usual miss for people who already attempted ${topic}. ${brainNote(ctx, "returning")}`),
      recommended: false,
    },
    {
      slot: "c",
      job: "search",
      title: `How ${clipPhrase(topic, 48)} actually works`,
      why: stripForecastLanguage(`Clear method payoff for people hunting ${topic}. ${brainNote(ctx, "search")}`),
      recommended: false,
    },
  ];
}

export function fallbackSections(ctx: EngineContext): SectionDraft[] {
  const topic = normalizeTopic(ctx.topic);
  const promise = ctx.selectedPackage?.title?.trim() || topic;
  const shape = scriptShapeFor(ctx);
  const rescueOpen = rescue(ctx)
    ? `This is a new cut for a video that already exists about ${topic} — not a sequel about building a system.`
    : `This is a cut about ${topic}, not a workflow demo.`;

  const hook: SectionDraft = {
    idx: 0,
    startLabel: "00:00",
    estS: shape.density === "short" ? 15 : 25,
    title: "Show the finished take",
    talkingPoints: `Open on the result for ${promise}. Name ${topic}. Promise the miss, the walkthrough, and one action.${identityScriptNote(ctx)}`,
    fullScript:
      shape.density === "short"
        ? `Don't explain ${topic} before you show it. ${rescueOpen} Here's the finished take: ${promise}. One miss, one fix, one action. Stay for the method.`
        : `Don't explain ${topic} before you show it. ${rescueOpen} Here's the finished take: ${promise}. Watch the first half minute — you'll see the result, not a preamble. Then I'll show where it usually falls apart, the walkthrough that keeps it intact, and one action you can actually do today. Stay if you want the method, not another outline.`,
    visualCue: "A-roll, then first proof on screen around 0:11",
  };

  const miss: SectionDraft = {
    idx: 1,
    startLabel: "00:32",
    estS: shape.density === "short" ? 40 : 90,
    title: `Where ${clipPhrase(topic, 36)} usually breaks`,
    talkingPoints: `Name the usual failure for ${topic}. Contrast the version that holds. One sentence on why more tools were not the issue.`,
    fullScript: `Most people lose ${topic} in the same place: they start explaining before the viewer has seen a result. The version that holds does the reverse. You show the finished move, then you name the three decisions that got you there. Tools were not the problem. Skipping the result was.`,
    visualCue: "A-roll + a simple contrast at 0:48",
  };

  const walk: SectionDraft = {
    idx: 2,
    startLabel: "02:10",
    estS: 160,
    title: `Walk ${clipPhrase(topic, 40)} for real`,
    talkingPoints: `Do the actual method for ${topic} on screen. Pause on the decision that changes the outcome. Say what would break if that decision flipped.`,
    fullScript: `Here is ${topic} in the real order I use it. I'm not walking a kanban. I'm walking the work. Watch this step — this is where the outcome changes. If you skip it, you get a draft that looks busy and still doesn't pay off ${promise}. Stay on this screen until the decision is obvious.`,
    visualCue: "You film the real screen for this topic",
  };

  const close: SectionDraft = {
    idx: 3,
    startLabel: "05:20",
    estS: 70,
    title: "One action before you close",
    talkingPoints: `One action for ${topic}. Write the payoff sentence. Film that sentence. Stop adding steps.`,
    fullScript: `Before you add another step to ${topic}, write one sentence: what does the viewer get if this works. Then do that sentence. That is the whole close. Not a challenge about a board. One action, then you're done.`,
    visualCue: "A-roll close",
  };

  // startLabel must match the running estS total — Kit chapters read startLabel, the Edit Plan sums estS.
  const paced = (rows: SectionDraft[]): SectionDraft[] => {
    let cursor = 0;
    return rows.map((section, idx) => {
      const row = { ...section, idx, startLabel: formatClock(cursor) };
      cursor += row.estS;
      return row;
    });
  };

  if (shape.sectionCount === 1) {
    return [
      {
        ...hook,
        fullScript: `${hook.fullScript} ${miss.fullScript} One action: do the version that shows the result first.`,
        talkingPoints: `Hook plus payoff for ${topic} in one spoken beat.`,
        estS: 45,
      },
    ];
  }
  if (shape.sectionCount === 2) {
    return paced([
      hook,
      {
        ...miss,
        title: close.title,
        talkingPoints: close.talkingPoints,
        fullScript: `${miss.fullScript} ${close.fullScript}`,
        visualCue: close.visualCue,
        estS: 40,
      },
    ]);
  }

  if (shape.sectionCount <= 4) {
    return paced([hook, miss, walk, close].slice(0, shape.sectionCount));
  }

  const extras: SectionDraft[] = [];
  for (let i = 0; i < shape.sectionCount - 4; i += 1) {
    extras.push({
      idx: 2 + i,
      startLabel: "00:00",
      estS: 140,
      title: `Decision ${i + 1} inside ${clipPhrase(topic, 28)}`,
      talkingPoints: `Stay on one decision for ${topic}. Name the fork, the cost of the wrong fork, and the move you actually make.`,
      fullScript: `This is decision ${i + 1} for ${topic}. I'm not adding a new framework. I'm showing the fork that changes ${promise}. If you take the other fork, the cut looks busy and still doesn't pay off. Watch this until the choice is obvious, then we keep walking.`,
      visualCue: "A-roll plus the real screen for this decision",
    });
  }

  return paced([hook, miss, ...extras, walk, close].slice(0, shape.sectionCount));
}

export function fallbackBroll(ctx: EngineContext): BrollDraft[] {
  const topic = normalizeTopic(ctx.topic);
  const graphic = ctx.identity.refs.length >= 3 ? "" : " Graphic-only until 3 face refs.";
  const allMoments: BrollDraft[] = [
    {
      sectionIdx: 0,
      kind: "film",
      title: `Show the finished ${clipPhrase(topic, 36)}`,
      prompt: `You film this: the real result for ${topic} on screen in the first 15s. Hero moment, not a title card.`,
    },
    {
      sectionIdx: 1,
      kind: "generate",
      title: `The usual miss on ${clipPhrase(topic, 32)}`,
      prompt: `8s hero clip: the failure mode for ${topic}, then snap to the working version. Do not generate the creator's face.${graphic}`,
    },
    {
      sectionIdx: 2,
      kind: "film",
      title: `Walk the real ${clipPhrase(topic, 32)}`,
      prompt: `You film this: the actual method for ${topic} on your screen. One hero beat, not a full AI film.`,
    },
  ];
  const sectionCount = Math.max(1, scriptShapeFor(ctx).sectionCount);
  return boundBrollToSections(allMoments, sectionCount);
}
