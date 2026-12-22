import { buildEditPlan, buildKitPack } from "./package-builders.ts";
import { replaceChaptersBlock } from "./publish.ts";
import type { EditPlan, KitPack } from "./production-package.ts";
import { recalculateScriptPacing, type PaceableSection } from "./script-pacing.ts";

export type SyncableSection = PaceableSection;

export function syncDependentsAfterScriptChange(input: {
  sections: SyncableSection[];
  moments: Array<{ sectionIdx: number; title: string; kind: string; prompt: string }>;
  existingEdit: EditPlan | null;
  existingKit: KitPack | null;
  title: string;
  topic: string;
  sourceUrl?: string | null;
  includePublishSources: boolean;
}): { sections: SyncableSection[]; editPlan: EditPlan; kit: KitPack } {
  const sections = recalculateScriptPacing(input.sections);
  const rebuilt = buildEditPlan({
    sections: sections.map((section) => ({
      idx: section.idx,
      title: section.title,
      startLabel: section.startLabel,
      estS: section.estS,
      visualCue: section.visualCue,
    })),
    moments: input.moments,
  });
  const editPlan: EditPlan = {
    rows: rebuilt.rows.map((row, index) => {
      const prev = input.existingEdit?.rows[index];
      if (!prev) return row;
      return {
        ...row,
        onScreen: prev.onScreen || row.onScreen,
        capture: prev.capture || row.capture,
        resources: prev.resources || row.resources,
        motionCue: prev.motionCue || row.motionCue,
      };
    }),
  };
  const rebuiltKit = buildKitPack({
    title: input.title,
    topic: input.topic,
    sections: sections.map((section) => ({
      startLabel: section.startLabel,
      title: section.title,
      fullScript: section.fullScript,
      talkingPoints: section.talkingPoints,
    })),
    sourceUrl: input.sourceUrl,
    includePublishSources: input.includePublishSources,
  });
  const kit: KitPack = input.existingKit
    ? {
        ...rebuiltKit,
        title: input.title || rebuiltKit.title,
        // A written description survives a script edit; only its chapters follow the new pacing.
        description: input.existingKit.description.trim()
          ? replaceChaptersBlock(input.existingKit.description, rebuiltKit.chapters)
          : rebuiltKit.description,
        tags: input.existingKit.tags.length > 0 ? input.existingKit.tags : rebuiltKit.tags,
        checklist: input.existingKit.checklist.length > 0 ? input.existingKit.checklist : rebuiltKit.checklist,
        sources: input.existingKit.sources,
        chapters: rebuiltKit.chapters,
      }
    : rebuiltKit;
  return { sections, editPlan, kit };
}
