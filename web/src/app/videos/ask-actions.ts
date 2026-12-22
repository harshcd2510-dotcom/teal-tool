"use server";

import { and, desc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { choiceTenantForOwned, getOwnedVideo, ownedIncludePublishSources } from "@/lib/videos/access";
import {
  hydrateProduceProgress,
  stageReadyForAsk,
} from "@/lib/videos/produce-progress";
import { llmCallsAllowed, llmConfigured } from "@/lib/llm";
import { applyChosenTitleToKit } from "@/lib/videos/package-builders";
import { syncDependentsAfterScriptChange } from "@/lib/videos/producer-sync";
import { wouldRestoreAskUndo } from "@/lib/videos/ask-undo-restore";
import type { EditPlan, KitPack, ResearchPack } from "@/lib/videos/production-package";
import {
  classifyAskTarget,
  emptyKitPack,
  emptyResearchPack,
  llmEditRewrite,
  llmKitRewrite,
  llmPackRewrite,
  llmResearchRewrite,
  llmSectionRewrite,
  llmTitleRewrite,
  localEditRewrite,
  localKitRewrite,
  localPackRewrite,
  localResearchRewrite,
  overlayPackVisuals,
  quietTitle,
  resolveAskTarget,
  rewriteHookLocal,
  tightenProse,
} from "@/lib/videos/ask-rewrite";
import { decideAskTurn, proposalFromIntent, proposalStateForVideo, crossStageProposal } from "@/lib/videos/ask-cross-stage";
import { isAskApplyStage, tabAllowsIntent } from "@/lib/videos/ask-target";
import { tealDigest, eventForAskUndo, eventForManualEdit, eventsForAskMutation } from "@/lib/intelligence/teal-choice-events";
import type { TealArtifactKind } from "@/lib/intelligence/teal-choice-events";
import { findLatestChoiceEvent, persistTealChoiceEventsQuietly } from "@/lib/intelligence/teal-choice-record";
import { meteredAction } from "@/lib/metering/session";
import { loadVideoVoice } from "@/lib/videos/engine-context";
import { researchDigest } from "@/lib/engines/research";
import { bestOffer, bestRefusalMessage, runBest } from "@/lib/llm/best";
import type { BestOffer } from "@/lib/llm/route-table";
import { parseContextSelection } from "@/lib/reference-library/context-chip";
import { loadContextPack } from "@/lib/reference-library/context-pack";

export type AskCrossStageProposalState = {
  fromStage: string;
  toStage: string;
  videoId: string;
  prompt: string;
  message: string;
  openHref: string;
  openLabel: string;
  applyLabel: string;
};

export type AskState = {
  error?: string;
  ok?: string;
  keepPrompt?: boolean;
  canUndo?: boolean;
  proposal?: AskCrossStageProposalState;
  /** Fresh Best offer after a Best ask (the balance moved). */
  best?: BestOffer;
} | null;

async function emitAskMutation(
  owned: NonNullable<Awaited<ReturnType<typeof getOwnedVideo>>>,
  input: {
    block: TealArtifactKind;
    artifactId?: string | null;
    optionId?: string | null;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    prompt?: string;
  },
) {
  const tenant = choiceTenantForOwned(owned);
  if (!tenant) return;
  const proposal = await findLatestChoiceEvent({
    channelId: tenant.channelId,
    videoId: owned.video.id,
    types: ["option_selected", "artifact_generated", "option_shown"],
    artifactId: input.artifactId ?? undefined,
  });
  await persistTealChoiceEventsQuietly(
    eventsForAskMutation({
      videoId: owned.video.id,
      block: input.block,
      artifactId: input.artifactId,
      optionId: input.optionId,
      proposalEventId: proposal?.id ?? null,
      before: input.before,
      after: input.after,
      prompt: input.prompt,
    }),
    choiceTenantForOwned(owned),
  );
}

/** Ask Teal free-text commands — cap before LLM routing. */
const ASK_PROMPT_MAX = 2000;

type AskTx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

const SCRIPT_CHANGED_DURING_ASK = "Script changed while Teal was writing. Nothing was applied. Try again.";

class ScriptChangedDuringAskError extends Error {}

function rethrowUnlessScriptChanged(error: unknown): false {
  if (error instanceof ScriptChangedDuringAskError) return false;
  throw error;
}

/**
 * Ask reads sections, waits on the model, then rewrites every section row. Re-read under row locks so a lock
 * toggle or manual save that landed during the model call is not silently overwritten.
 */
async function assertScriptUnchangedSinceRead(
  tx: AskTx,
  videoId: string,
  read: Array<{ id: string; locked: boolean; talkingPoints: string; fullScript: string }>,
) {
  const current = await tx
    .select({
      id: schema.sections.id,
      locked: schema.sections.locked,
      talkingPoints: schema.sections.talkingPoints,
      fullScript: schema.sections.fullScript,
    })
    .from(schema.sections)
    .where(eq(schema.sections.videoId, videoId))
    .for("update");
  if (current.length !== read.length) throw new ScriptChangedDuringAskError();
  const byId = new Map(current.map((row) => [row.id, row]));
  for (const prev of read) {
    const now = byId.get(prev.id);
    if (
      !now ||
      now.locked !== prev.locked ||
      now.talkingPoints !== prev.talkingPoints ||
      now.fullScript !== prev.fullScript
    ) {
      throw new ScriptChangedDuringAskError();
    }
  }
}

async function requireOwned(videoId: string) {
  const session = await auth();
  if (!session?.user?.id) return null;
  return getOwnedVideo(session.user.id, videoId);
}

/** The section just before or after `idx`, for rewrites that must flow into their neighbours. */
function neighbour(
  sections: Array<{ idx: number; title: string; talkingPoints: string }>,
  idx: number,
  step: -1 | 1,
): { title: string; talkingPoints: string } | null {
  const row = sections.find((item) => item.idx === idx + step);
  return row ? { title: row.title, talkingPoints: row.talkingPoints } : null;
}

function asResearch(value: unknown, topic: string): ResearchPack {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyResearchPack(topic);
  const row = value as ResearchPack;
  return {
    ...emptyResearchPack(topic),
    ...row,
    usefulMaterial: Array.isArray(row.usefulMaterial) ? row.usefulMaterial : [],
    sources: Array.isArray(row.sources) ? row.sources : [],
    relatedVideos: Array.isArray(row.relatedVideos) ? row.relatedVideos : [],
    ideasAndAngles: Array.isArray(row.ideasAndAngles) ? row.ideasAndAngles : [],
  };
}

function asEditPlan(value: unknown): EditPlan {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { rows: [] };
  const rows = (value as EditPlan).rows;
  return { rows: Array.isArray(rows) ? rows : [] };
}

function asKit(value: unknown, title: string): KitPack {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyKitPack(title);
  const row = value as KitPack;
  return {
    ...emptyKitPack(title),
    ...row,
    tags: Array.isArray(row.tags) ? row.tags : [],
    checklist: Array.isArray(row.checklist) ? row.checklist : [],
  };
}

export async function toggleSectionLock(formData: FormData) {
  const videoId = String(formData.get("videoId") ?? "");
  const sectionId = String(formData.get("sectionId") ?? "");
  const nextLocked = String(formData.get("locked") ?? "") === "1";
  if (!videoId || !sectionId) return;

  const owned = await requireOwned(videoId);
  if (!owned) return;

  const db = getDb();
  const [section] = await db
    .select()
    .from(schema.sections)
    .where(and(eq(schema.sections.id, sectionId), eq(schema.sections.videoId, videoId)))
    .limit(1);
  if (!section) return;
  if (section.locked === nextLocked) {
    revalidatePath(`/videos/${videoId}`);
    return;
  }

  await db.update(schema.sections).set({ locked: nextLocked }).where(eq(schema.sections.id, section.id));
  await db
    .update(schema.videos)
    .set({ updatedAt: new Date() })
    .where(eq(schema.videos.id, videoId));
  await db.insert(schema.interventions).values({
    videoId,
    stage: "changed",
    block: section.idx === 0 ? "hook" : "section",
    actor: "user",
    beforeJson: { locked: section.locked, sectionId: section.id, idx: section.idx },
    afterJson: { locked: nextLocked, sectionId: section.id, idx: section.idx },
  });
  await persistTealChoiceEventsQuietly(
    [
      eventForManualEdit({
        videoId,
        block: section.idx === 0 ? "hook" : "section",
        artifactId: section.id,
        before: { locked: section.locked },
        after: { locked: nextLocked },
      }),
    ],
    choiceTenantForOwned(owned),
  );
  revalidatePath(`/videos/${videoId}`);
}

async function persistScriptDependents(input: {
  db: Pick<ReturnType<typeof getDb>, "update">;
  videoId: string;
  topic: string;
  title: string;
  sourceUrl: string | null;
  includePublishSources: boolean;
  existingEdit: EditPlan;
  existingKit: KitPack;
  sections: Array<{
    id: string;
    idx: number;
    title: string;
    startLabel: string;
    estS: number;
    talkingPoints: string;
    fullScript: string;
    visualCue: string;
    locked: boolean;
  }>;
  moments: Array<{ sectionIdx: number; title: string; kind: string; prompt: string }>;
}) {
  const synced = syncDependentsAfterScriptChange({
    sections: input.sections.map((section) => ({
      idx: section.idx,
      title: section.title,
      startLabel: section.startLabel,
      estS: section.estS,
      talkingPoints: section.talkingPoints,
      fullScript: section.fullScript,
      visualCue: section.visualCue,
      locked: section.locked,
    })),
    moments: input.moments,
    existingEdit: input.existingEdit,
    existingKit: input.existingKit,
    title: input.title,
    topic: input.topic,
    sourceUrl: input.sourceUrl,
    includePublishSources: input.includePublishSources,
  });
  for (const next of synced.sections) {
    const section = input.sections.find((item) => item.idx === next.idx);
    if (!section) continue;
    await input.db
      .update(schema.sections)
      .set({
        talkingPoints: next.talkingPoints,
        fullScript: next.fullScript,
        estS: next.estS,
        startLabel: next.startLabel,
      })
      .where(eq(schema.sections.id, section.id));
  }
  await input.db
    .update(schema.videos)
    .set({
      editPlanJson: synced.editPlan,
      kitJson: synced.kit,
      updatedAt: new Date(),
    })
    .where(eq(schema.videos.id, input.videoId));
}

export async function askOnVideo(...args: Parameters<typeof askOnVideoImpl>): ReturnType<typeof askOnVideoImpl> {
  return meteredAction(() => askOnVideoWithBest(...args), (error) => ({ error, keepPrompt: true }));
}

/** Best · 2: an Ask Teal edit is a small action. Charged only when a Best model's edit landed. */
async function askOnVideoWithBest(prev: AskState, formData: FormData): Promise<AskState> {
  if (String(formData.get("best") ?? "") !== "1") return askOnVideoImpl(prev, formData);
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return askOnVideoImpl(prev, formData);
  const best = await runBest({ userId, size: "small", reason: "best:ask" }, () => askOnVideoImpl(prev, formData), {
    delivered: (state) => Boolean(state?.ok),
  });
  const offer = await bestOffer(userId, "small");
  if (!best.ok) return { error: bestRefusalMessage(best.refused), keepPrompt: true, best: offer };
  return { ...best.value, best: offer };
}

async function askOnVideoImpl(_prev: AskState, formData: FormData): Promise<AskState> {
  const videoId = String(formData.get("videoId") ?? "");
  const prompt = String(formData.get("prompt") ?? "").trim();
  const tab = String(formData.get("tab") ?? "").trim();
  const applyStage = String(formData.get("applyStage") ?? "").trim();
  if (!videoId) return { error: "Missing video.", keepPrompt: true };
  if (!prompt) return { error: "Say what to change in this pack.", keepPrompt: true };
  if (prompt.length > ASK_PROMPT_MAX) {
    return { error: `Keep commands under ${ASK_PROMPT_MAX} characters.`, keepPrompt: true };
  }

  const owned = await requireOwned(videoId);
  if (!owned) return { error: "Video not found.", keepPrompt: true };

  const produceProgress = hydrateProduceProgress({
    produceProgressJson: owned.video.produceProgressJson,
    status: owned.video.status,
    researchJson: owned.video.researchJson,
    kitJson: owned.video.kitJson,
  });

  const db = getDb();
  const [packages, sections, moments] = await Promise.all([
    db.select().from(schema.packages).where(eq(schema.packages.videoId, videoId)),
    db.select().from(schema.sections).where(eq(schema.sections.videoId, videoId)),
    db.select().from(schema.brollMoments).where(eq(schema.brollMoments.videoId, videoId)),
  ]);
  const orderedSections = sections.slice().sort((a, b) => a.idx - b.idx);
  const chosen =
    packages.find((item) => item.chosen) ??
    packages.find((item) => item.recommended) ??
    packages[0];
  if (!chosen) return { error: "No package on this Video.", keepPrompt: true };

  const turn = decideAskTurn({
    prompt,
    tab,
    videoKind: owned.video.kind,
    applyStage,
    sectionCount: orderedSections.length,
  });
  if (turn.kind === "refuse") return { error: turn.reason, keepPrompt: true };
  if (turn.kind === "propose") {
    return {
      keepPrompt: true,
      proposal: proposalStateForVideo(turn.proposal, videoId),
    };
  }

  const mutateTab = turn.tab;
  if (!stageReadyForAsk(produceProgress, mutateTab || "workspace", owned.video.kind)) {
    const label = isAskApplyStage(mutateTab)
      ? mutateTab.charAt(0).toUpperCase() + mutateTab.slice(1)
      : "This stage";
    const retryProposal =
      turn.appliedCrossStage ? crossStageProposal(prompt, {
        tab,
        videoKind: owned.video.kind,
        sectionCount: orderedSections.length,
      }) : null;
    return {
      error: `${label} is still building. Wait until it is ready, or retry if it failed.`,
      keepPrompt: true,
      ...(retryProposal ? { proposal: proposalStateForVideo(retryProposal, videoId) } : {}),
    };
  }

  const mutateCtx = {
    tab: mutateTab || undefined,
    videoKind: owned.video.kind,
    sectionCount: orderedSections.length,
  };
  const target = resolveAskTarget(prompt, mutateCtx) ?? (await classifyAskTarget(prompt, mutateCtx));
  if (target && owned.video.kind !== "rescue" && mutateTab && isAskApplyStage(mutateTab) && !tabAllowsIntent(mutateTab, target, prompt)) {
    const late = proposalFromIntent(prompt, mutateTab, target);
    if (late) {
      return {
        keepPrompt: true,
        proposal: proposalStateForVideo(late, videoId),
      };
    }
  }
  if (!target) {
    if (llmConfigured() && !(await llmCallsAllowed())) {
      return { error: "Development LLM budget reached. Engines fall back to templates until you reset or override.", keepPrompt: true };
    }
    return {
      error: llmConfigured()
        ? "Say what to change — this stage, or the title, hook, a section, or the pack."
        : "Engine key not set",
      keepPrompt: true,
    };
  }

  const topic = owned.video.topicInput;
  // Context chip: only the model rewrites read it, so load it on first use.
  const contextBrief = async () =>
    (await loadContextPack(db, owned.video.userId, parseContextSelection(formData), `${topic} ${prompt}`)).brief || undefined;
  const research = asResearch(owned.video.researchJson, topic);
  const editPlan = asEditPlan(owned.video.editPlanJson);
  const kit = asKit(owned.video.kitJson, chosen.title);
  const momentRows = orderedSections.flatMap((section) =>
    moments
      .filter((moment) => moment.sectionId === section.id)
      .map((moment) => ({
        sectionIdx: section.idx,
        title: moment.title,
        kind: moment.kind,
        prompt: moment.prompt,
      })),
  );

  if (target.kind === "research") {
    const next =
      (llmConfigured() && (await llmCallsAllowed())
        ? await llmResearchRewrite({ prompt, topic, pack: research, context: await contextBrief() })
        : null) ?? localResearchRewrite(research, prompt);
    if (JSON.stringify(next.usefulMaterial) === JSON.stringify(research.usefulMaterial)) {
      return { ok: "Research already has that. Left it.", keepPrompt: true };
    }
    await db.transaction(async (tx) => {
      await tx
        .update(schema.videos)
        .set({ researchJson: next, updatedAt: new Date() })
        .where(eq(schema.videos.id, videoId));
      await tx.insert(schema.interventions).values({
        videoId,
        stage: "changed",
        block: "research",
        actor: "ask",
        beforeJson: { restore: "research", pack: research, prompt },
        afterJson: { prompt, n: next.usefulMaterial.length },
      });
    });
    revalidatePath(`/videos/${videoId}`);
    await emitAskMutation(owned, {
      block: "research",
      before: { n: research.usefulMaterial.length },
      after: { n: next.usefulMaterial.length },
      prompt,
    });
    return { ok: "Research tray updated. Script, Edit, and Kit left alone.", canUndo: true };
  }

  if (target.kind === "edit_plan") {
    const next =
      (llmConfigured() && (await llmCallsAllowed())
        ? await llmEditRewrite({
            prompt,
            topic,
            plan: editPlan,
            sections: orderedSections.map((item) => ({ idx: item.idx, title: item.title, talkingPoints: item.talkingPoints })),
          })
        : null) ??
      localEditRewrite(editPlan, prompt);
    await db.transaction(async (tx) => {
      await tx
        .update(schema.videos)
        .set({ editPlanJson: next, updatedAt: new Date() })
        .where(eq(schema.videos.id, videoId));
      await tx.insert(schema.interventions).values({
        videoId,
        stage: "changed",
        block: "edit",
        actor: "ask",
        beforeJson: { restore: "edit", plan: editPlan, prompt },
        afterJson: { prompt, rows: next.rows.length },
      });
    });
    revalidatePath(`/videos/${videoId}`);
    await emitAskMutation(owned, {
      block: "edit",
      before: { rows: editPlan.rows.length },
      after: { rows: next.rows.length },
      prompt,
    });
    return { ok: "Edit plan updated. Spoken script left alone.", canUndo: true };
  }

  if (target.kind === "kit") {
    const next =
      (llmConfigured() && (await llmCallsAllowed())
        ? await llmKitRewrite({
            prompt,
            topic,
            kit,
            research: researchDigest(research),
            copy: (await loadVideoVoice(owned.video.userId, videoId))?.copy,
          })
        : null) ??
      localKitRewrite(kit, prompt);
    await db.transaction(async (tx) => {
      await tx
        .update(schema.videos)
        .set({ kitJson: next, updatedAt: new Date() })
        .where(eq(schema.videos.id, videoId));
      await tx.insert(schema.interventions).values({
        videoId,
        stage: "changed",
        block: "kit",
        actor: "ask",
        beforeJson: { restore: "kit", kit, prompt },
        afterJson: { prompt, tags: next.tags },
      });
    });
    revalidatePath(`/videos/${videoId}`);
    await emitAskMutation(owned, {
      block: "kit",
      before: { tags: kit.tags.length },
      after: { tags: next.tags.length },
      prompt,
    });
    return { ok: "Kit updated. Script left alone.", canUndo: true };
  }

  if (target.kind === "pack" || target.kind === "thumbnail") {
    const local = localPackRewrite({
      prompt,
      topic,
      title: chosen.title,
      sections: orderedSections.map((item) => ({
        idx: item.idx,
        talkingPoints: item.talkingPoints,
        fullScript: item.fullScript,
        locked: target.kind === "thumbnail" ? true : item.locked,
      })),
      packages: packages.map((item) => ({
        slot: item.slot,
        title: item.title,
        thumbSpecJson: item.thumbSpecJson,
      })),
      moments: moments.map((item) => ({
        id: item.id,
        title: item.title,
        prompt: item.prompt,
        clipSpecJson: item.clipSpecJson,
      })),
    });
    let pack = local;
    if (target.kind === "pack" && llmConfigured() && (await llmCallsAllowed())) {
      const llm = await llmPackRewrite({
        prompt,
        topic,
        context: await contextBrief(),
        voice: await loadVideoVoice(owned.video.userId, videoId),
        title: chosen.title,
        sections: orderedSections.map((item) => ({
          idx: item.idx,
          title: item.title,
          talkingPoints: item.talkingPoints,
          fullScript: item.fullScript,
          locked: item.locked,
        })),
        packages: packages.map((item) => ({
          slot: item.slot,
          title: item.title,
          thumbSpecJson: item.thumbSpecJson,
        })),
        moments: moments.map((item) => ({
          id: item.id,
          title: item.title,
          prompt: item.prompt,
          clipSpecJson: item.clipSpecJson,
        })),
      });
      if (llm) {
        const visuals = overlayPackVisuals(local, llm);
        pack = {
          ...local,
          title: quietTitle(llm.title, topic) || llm.title,
          sections: llm.sections,
          thumbnails: visuals.thumbnails,
          clips: visuals.clips,
        };
      }
    }
    const changed: string[] = [];
    const nextSections = orderedSections.map((section) => {
      if (target.kind === "thumbnail") return section;
      const next = pack.sections.find((item) => item.idx === section.idx);
      if (!next || section.locked) return section;
      return { ...section, talkingPoints: next.talkingPoints, fullScript: next.fullScript };
    });
    const scriptChanged = nextSections.some((section, i) => {
      const prev = orderedSections[i]!;
      return section.talkingPoints !== prev.talkingPoints || section.fullScript !== prev.fullScript;
    });
    const titleChanged = target.kind === "pack" && pack.title !== chosen.title;
    if (titleChanged) changed.push("title");
    if (scriptChanged) changed.push("script");

    const packApplied = await db.transaction(async (tx) => {
      if (scriptChanged) await assertScriptUnchangedSinceRead(tx, videoId, orderedSections);
      if (titleChanged) {
        await tx.update(schema.packages).set({ title: pack.title }).where(eq(schema.packages.id, chosen.id));
      }
      if (scriptChanged) {
        await persistScriptDependents({
          db: tx,
          videoId,
          topic,
          title: pack.title,
          sourceUrl: owned.video.sourceUrl,
          includePublishSources: await ownedIncludePublishSources(owned),
          existingEdit: editPlan,
          existingKit: titleChanged ? applyChosenTitleToKit(kit, pack.title) : kit,
          sections: nextSections,
          moments: momentRows,
        });
      } else if (titleChanged) {
        await tx
          .update(schema.videos)
          .set({ kitJson: applyChosenTitleToKit(kit, pack.title), updatedAt: new Date() })
          .where(eq(schema.videos.id, videoId));
      }
      if (target.kind === "pack" || target.kind === "thumbnail") {
        for (const next of pack.thumbnails) {
          const pkg = packages.find((item) => item.slot === next.slot);
          if (!pkg) continue;
          const prev = JSON.stringify(pkg.thumbSpecJson ?? null);
          const nextJson = JSON.stringify(next.spec);
          if (prev === nextJson) continue;
          await tx.update(schema.packages).set({ thumbSpecJson: next.spec }).where(eq(schema.packages.id, pkg.id));
          if (!changed.includes("thumbs")) changed.push("thumbs");
        }
      }
      if (target.kind === "pack") {
        for (const next of pack.clips) {
          const moment = moments.find((item) => item.id === next.id);
          if (!moment) continue;
          if (
            moment.title === next.title &&
            moment.prompt === next.prompt &&
            JSON.stringify(moment.clipSpecJson ?? null) === JSON.stringify(next.spec)
          ) {
            continue;
          }
          await tx
            .update(schema.brollMoments)
            .set({ title: next.title, prompt: next.prompt, clipSpecJson: next.spec })
            .where(eq(schema.brollMoments.id, moment.id));
          if (!changed.includes("clips")) changed.push("clips");
        }
      }
      if (changed.length === 0) return;
      if (!scriptChanged && !titleChanged) {
        await tx
          .update(schema.videos)
          .set({ updatedAt: new Date() })
          .where(eq(schema.videos.id, videoId));
      }
      await tx.insert(schema.interventions).values({
        videoId,
        stage: "changed",
        block: "package",
        actor: "ask",
        beforeJson: {
          restore: "pack",
          prompt,
          title: chosen.title,
          packageId: chosen.id,
          kit,
          editPlan,
          sections: orderedSections.map((section) => ({
            id: section.id,
            idx: section.idx,
            talkingPoints: section.talkingPoints,
            fullScript: section.fullScript,
          })),
          thumbs: packages.map((pkg) => ({ id: pkg.id, spec: pkg.thumbSpecJson ?? null })),
          clips: moments.map((moment) => ({
            id: moment.id,
            title: moment.title,
            prompt: moment.prompt,
            spec: moment.clipSpecJson ?? null,
          })),
        },
        afterJson: { prompt, title: pack.title, changed },
      });
    }).then(() => true, rethrowUnlessScriptChanged);
    if (!packApplied) return { error: SCRIPT_CHANGED_DURING_ASK, keepPrompt: true };
    if (changed.length === 0) {
      return { ok: "Pack already reads that way. Left it.", keepPrompt: true };
    }
    revalidatePath(`/videos/${videoId}`);
    await emitAskMutation(owned, {
      block: "package",
      artifactId: chosen.id,
      optionId: chosen.slot,
      before: { title: chosen.title },
      after: { title: pack.title, changed },
      prompt,
    });
    return { ok: `Updated ${changed.join(", ")} together.`, canUndo: true };
  }

  if (target.kind === "title") {
    const llmTitle = await llmTitleRewrite({
      prompt,
      topic,
      title: chosen.title,
      promise: research.brief?.promise,
      hook: orderedSections[0]?.fullScript,
      otherTitles: packages.filter((item) => item.id !== chosen.id).map((item) => item.title),
      copy: (await loadVideoVoice(owned.video.userId, videoId))?.copy,
    });
    const nextTitle = llmTitle ?? quietTitle(chosen.title, topic);
    if (nextTitle === chosen.title) {
      return { ok: "Title already reads straight. Left it.", keepPrompt: true };
    }
    const nextKit = applyChosenTitleToKit(kit, nextTitle);
    await db.transaction(async (tx) => {
      await tx.update(schema.packages).set({ title: nextTitle }).where(eq(schema.packages.id, chosen.id));
      await tx
        .update(schema.videos)
        .set({ kitJson: nextKit, updatedAt: new Date() })
        .where(eq(schema.videos.id, videoId));
      await tx.insert(schema.interventions).values({
        videoId,
        stage: "changed",
        block: "title",
        actor: "ask",
        beforeJson: { restore: "title", packageId: chosen.id, title: chosen.title, kit, prompt },
        afterJson: { packageId: chosen.id, title: nextTitle, prompt },
      });
    });
    revalidatePath(`/videos/${videoId}`);
    await emitAskMutation(owned, {
      block: "title",
      artifactId: chosen.id,
      optionId: chosen.slot,
      before: { title: chosen.title },
      after: { title: nextTitle },
      prompt,
    });
    return { ok: `Title is quieter: “${nextTitle}”.`, canUndo: true };
  }

  const idx = target.kind === "hook" ? 0 : target.idx;
  const section = orderedSections.find((item) => item.idx === idx);
  if (!section) return { error: `Section ${idx} is not on this Video.`, keepPrompt: true };
  if (section.locked) {
    return { error: idx === 0 ? "Hook is locked." : `Section ${idx} is locked.`, keepPrompt: true };
  }

  const llmSection = await llmSectionRewrite({
    prompt,
    topic,
    packageTitle: chosen.title,
    idx: section.idx,
    title: section.title,
    talkingPoints: section.talkingPoints,
    fullScript: section.fullScript,
    isHook: idx === 0,
    voice: await loadVideoVoice(owned.video.userId, videoId),
    before: neighbour(orderedSections, section.idx, -1),
    after: neighbour(orderedSections, section.idx, 1),
    research: researchDigest(research, 2500),
  });

  const talkingPoints = llmSection?.talkingPoints ?? tightenProse(section.talkingPoints);
  const fullScript =
    llmSection?.fullScript ??
    (idx === 0 ? rewriteHookLocal(section.fullScript, topic) : tightenProse(section.fullScript));

  if (talkingPoints === section.talkingPoints && fullScript === section.fullScript) {
    return {
      error: llmConfigured() ? "That block already reads that way." : "Engine key not set",
      keepPrompt: true,
    };
  }

  const nextSections = orderedSections.map((item) =>
    item.id === section.id ? { ...item, talkingPoints, fullScript } : item,
  );
  const sectionApplied = await db.transaction(async (tx) => {
    await assertScriptUnchangedSinceRead(tx, videoId, orderedSections);
    await persistScriptDependents({
      db: tx,
      videoId,
      topic,
      title: chosen.title,
      sourceUrl: owned.video.sourceUrl,
      includePublishSources: await ownedIncludePublishSources(owned),
      existingEdit: editPlan,
      existingKit: kit,
      sections: nextSections,
      moments: momentRows,
    });
    await tx.insert(schema.interventions).values({
      videoId,
      stage: "changed",
      block: idx === 0 ? "hook" : "section",
      actor: "ask",
      beforeJson: {
        restore: "script",
        prompt,
        kit,
        editPlan,
        sections: orderedSections.map((item) => ({
          id: item.id,
          idx: item.idx,
          talkingPoints: item.talkingPoints,
          fullScript: item.fullScript,
        })),
      },
      afterJson: { sectionId: section.id, idx: section.idx, talkingPoints, fullScript, prompt },
    });
  }).then(() => true, rethrowUnlessScriptChanged);
  if (!sectionApplied) return { error: SCRIPT_CHANGED_DURING_ASK, keepPrompt: true };
  revalidatePath(`/videos/${videoId}`);
  await emitAskMutation(owned, {
    block: idx === 0 ? "hook" : "section",
    artifactId: section.id,
    before: {
      talkingDigest: tealDigest(section.talkingPoints),
      scriptDigest: tealDigest(section.fullScript),
    },
    after: {
      talkingDigest: tealDigest(talkingPoints),
      scriptDigest: tealDigest(fullScript),
    },
    prompt,
  });
  return {
    ok:
      idx === 0
        ? "Hook rewritten. Timing, Edit Plan, and Kit chapters synced. Other sections left alone."
        : `Section ${idx} rewritten. Timing, Edit Plan, and Kit chapters synced. Other blocks left alone.`,
    canUndo: true,
  };
}

export async function undoLastAsk(_prev: AskState, formData: FormData): Promise<AskState> {
  const videoId = String(formData.get("videoId") ?? "");
  if (!videoId) return { error: "Missing video.", keepPrompt: true };

  const owned = await requireOwned(videoId);
  if (!owned) return { error: "Video not found.", keepPrompt: true };

  const db = getDb();
  const [last] = await db
    .select()
    .from(schema.interventions)
    .where(and(eq(schema.interventions.videoId, videoId), eq(schema.interventions.actor, "ask")))
    .orderBy(desc(schema.interventions.at))
    .limit(1);
  if (!last?.beforeJson || typeof last.beforeJson !== "object" || Array.isArray(last.beforeJson)) {
    return { error: "Nothing to undo.", keepPrompt: true };
  }
  const before = last.beforeJson as Record<string, unknown>;
  const restore = String(before.restore ?? "");
  if (!["research", "edit", "kit", "title", "script", "pack"].includes(restore)) {
    return { error: "That edit cannot be undone.", keepPrompt: true };
  }

  const [packages, sections] = await Promise.all([
    db.select().from(schema.packages).where(eq(schema.packages.videoId, videoId)),
    db.select().from(schema.sections).where(eq(schema.sections.videoId, videoId)),
  ]);
  const orderedSections = sections.slice().sort((a, b) => a.idx - b.idx);
  const chosen =
    packages.find((item) => item.chosen) ?? packages.find((item) => item.recommended) ?? packages[0];
  if (!wouldRestoreAskUndo(restore, before, chosen?.id)) {
    return { error: "Nothing to undo.", keepPrompt: true };
  }
  const topic = owned.video.topicInput;
  const kit = asKit(owned.video.kitJson, chosen?.title ?? topic);
  const editPlan = asEditPlan(owned.video.editPlanJson);
  const moments = await db.select().from(schema.brollMoments).where(eq(schema.brollMoments.videoId, videoId));
  const momentRows = orderedSections.flatMap((section) =>
    moments
      .filter((moment) => moment.sectionId === section.id)
      .map((moment) => ({
        sectionIdx: section.idx,
        title: moment.title,
        kind: moment.kind,
        prompt: moment.prompt,
      })),
  );

  let didRestore = false;
  await db.transaction(async (tx) => {
    if (restore === "research" && before.pack) {
      await tx
        .update(schema.videos)
        .set({ researchJson: before.pack, updatedAt: new Date() })
        .where(eq(schema.videos.id, videoId));
      didRestore = true;
    } else if (restore === "edit" && before.plan) {
      await tx
        .update(schema.videos)
        .set({ editPlanJson: before.plan, updatedAt: new Date() })
        .where(eq(schema.videos.id, videoId));
      didRestore = true;
    } else if (restore === "kit" && before.kit) {
      await tx
        .update(schema.videos)
        .set({ kitJson: before.kit, updatedAt: new Date() })
        .where(eq(schema.videos.id, videoId));
      didRestore = true;
    } else if (restore === "title") {
      const packageId = String(before.packageId ?? chosen?.id ?? "");
      const title = String(before.title ?? "");
      if (packageId && title) {
        await tx.update(schema.packages).set({ title }).where(eq(schema.packages.id, packageId));
        didRestore = true;
        // Put the title back on the Kit as it is now. The snapshot Kit can predate a Kit build, a package
        // choice, or other Kit edits; restoring it wholesale would erase those.
        if (packageId === chosen?.id && owned.video.kitJson && typeof owned.video.kitJson === "object") {
          await tx
            .update(schema.videos)
            .set({ kitJson: applyChosenTitleToKit(kit, title), updatedAt: new Date() })
            .where(eq(schema.videos.id, videoId));
        }
      } else if (before.kit) {
        await tx
          .update(schema.videos)
          .set({ kitJson: before.kit, updatedAt: new Date() })
          .where(eq(schema.videos.id, videoId));
        didRestore = true;
      }
    } else if (restore === "script" || restore === "pack") {
      const prior = Array.isArray(before.sections) ? before.sections : [];
      // A section Ask only rewrote one block; the snapshot of the others must not overwrite later manual edits.
      const after =
        last.afterJson && typeof last.afterJson === "object" && !Array.isArray(last.afterJson)
          ? (last.afterJson as Record<string, unknown>)
          : {};
      const onlySectionId = restore === "script" && typeof after.sectionId === "string" ? after.sectionId : null;
      const restored = orderedSections.map((section) => {
        if (onlySectionId && section.id !== onlySectionId) return section;
        const row = prior.find((item) => item && typeof item === "object" && (item as { id?: string }).id === section.id) as
          | { talkingPoints?: string; fullScript?: string }
          | undefined;
        if (!row) return section;
        return {
          ...section,
          talkingPoints: typeof row.talkingPoints === "string" ? row.talkingPoints : section.talkingPoints,
          fullScript: typeof row.fullScript === "string" ? row.fullScript : section.fullScript,
        };
      });
      // Rebuild Edit/Kit from what is persisted now, not the Ask-time snapshot: Edit/Kit may have finished
      // building (or been edited) after the Ask, and the snapshot would wipe that work.
      const restoresChosenTitle =
        restore === "pack" && typeof before.title === "string" && before.title && before.packageId === chosen?.id;
      const priorTitle = restoresChosenTitle ? String(before.title) : chosen?.title ?? topic;
      if (restore === "pack" && typeof before.packageId === "string" && before.packageId && typeof before.title === "string") {
        await tx.update(schema.packages).set({ title: before.title }).where(eq(schema.packages.id, before.packageId));
      }
      if (restore === "pack" && Array.isArray(before.thumbs)) {
        for (const thumb of before.thumbs) {
          if (!thumb || typeof thumb !== "object") continue;
          const row = thumb as { id?: string; spec?: unknown };
          if (!row.id) continue;
          await tx.update(schema.packages).set({ thumbSpecJson: row.spec ?? null }).where(eq(schema.packages.id, row.id));
        }
      }
      if (restore === "pack" && Array.isArray(before.clips)) {
        for (const clip of before.clips) {
          if (!clip || typeof clip !== "object") continue;
          const row = clip as { id?: string; title?: string; prompt?: string; spec?: unknown };
          if (!row.id) continue;
          await tx
            .update(schema.brollMoments)
            .set({
              ...(typeof row.title === "string" ? { title: row.title } : {}),
              ...(typeof row.prompt === "string" ? { prompt: row.prompt } : {}),
              clipSpecJson: row.spec ?? null,
            })
            .where(eq(schema.brollMoments.id, row.id));
        }
      }
      await persistScriptDependents({
        db: tx,
        videoId,
        topic,
        title: priorTitle,
        sourceUrl: owned.video.sourceUrl,
        includePublishSources: await ownedIncludePublishSources(owned),
        existingEdit: editPlan,
        existingKit: kit,
        sections: restored,
        moments: momentRows,
      });
      didRestore = true;
    } else {
      return;
    }
    await tx.insert(schema.interventions).values({
      videoId,
      stage: "changed",
      block: last.block,
      actor: "ask",
      beforeJson: { restore: "undo", undoneId: last.id },
      afterJson: { undoneId: last.id },
    });
  });

  if (!didRestore) {
    return { error: "Nothing to undo.", keepPrompt: true };
  }

  const tenant = choiceTenantForOwned(owned);
  const parent = tenant
    ? await findLatestChoiceEvent({
        channelId: tenant.channelId,
        videoId,
        types: ["producer_mutation_applied"],
      })
    : null;
  const undoBlock =
    last.block === "hook" ||
    last.block === "section" ||
    last.block === "title" ||
    last.block === "package" ||
    last.block === "research" ||
    last.block === "edit" ||
    last.block === "kit" ||
    last.block === "thumb" ||
    last.block === "broll"
      ? last.block
      : "package";
  await persistTealChoiceEventsQuietly(
    [
      eventForAskUndo({
        videoId,
        block: undoBlock,
        parentEventId: parent?.id ?? last.id,
        undoneInterventionId: last.id,
      }),
    ],
    choiceTenantForOwned(owned),
  );

  revalidatePath(`/videos/${videoId}`);
  return { ok: "Undid the last edit.", keepPrompt: true };
}
