import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { VerifiedLesson } from "@/lib/engines/types";
import { MIN_LESSON_EVIDENCE } from "@/lib/intelligence/thresholds";
import { draftVerifiedLessons, readBrainFacts } from "@/lib/intelligence/verified-lessons";

export { MIN_LESSON_EVIDENCE, draftVerifiedLessons, readBrainFacts };

function confidenceFor(n: number): "medium" | "high" {
  return n >= 15 ? "high" : "medium";
}

export async function syncVerifiedLessons(
  channelId: string,
  packaging: Record<string, unknown>,
  content: Record<string, unknown>,
) {
  const db = getDb();
  const facts = readBrainFacts(packaging, content);
  const wanted = draftVerifiedLessons(facts);
  const wantedKeys = new Set(wanted.map((item) => item.key));
  const existing = await db
    .select()
    .from(schema.lessons)
    .where(eq(schema.lessons.channelId, channelId));
  const byKey = new Map(
    existing
      .filter((row) => typeof row.baselineWindow === "string" && row.baselineWindow.startsWith("verified:"))
      .map((row) => [row.baselineWindow as string, row]),
  );

  for (const [key, prev] of byKey) {
    if (wantedKeys.has(key)) continue;
    await db
      .update(schema.lessons)
      .set({
        applied: false,
        confidence: "low",
      })
      .where(eq(schema.lessons.id, prev.id));
  }

  for (const item of wanted) {
    const prev = byKey.get(item.key);
    const confidence = confidenceFor(facts.learningVideoN);
    if (prev) {
      await db
        .update(schema.lessons)
        .set({
          belief: item.belief,
          evidenceN: facts.learningVideoN,
          confidence,
          applied: false,
        })
        .where(eq(schema.lessons.id, prev.id));
    } else {
      await db.insert(schema.lessons).values({
        channelId,
        kind: item.kind,
        belief: item.belief,
        evidenceN: facts.learningVideoN,
        confidence,
        applied: false,
        baselineWindow: item.key,
      });
    }
  }
}

export async function loadVerifiedLessons(channelId: string): Promise<VerifiedLesson[]> {
  const db = getDb();
  const all = await db
    .select()
    .from(schema.lessons)
    .where(
      and(
        eq(schema.lessons.channelId, channelId),
        inArray(schema.lessons.confidence, ["medium", "high"]),
      ),
    );
  return all
    .filter(
      (row) =>
        row.applied === true &&
        row.evidenceN >= MIN_LESSON_EVIDENCE &&
        !/20\s*[–—-]\s*30/.test(row.belief),
    )
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      belief: row.belief,
      evidenceN: row.evidenceN,
      confidence: row.confidence,
      applied: true as const,
    }));
}

export async function markLessonsApplied(ids: string[]) {
  if (ids.length === 0) return;
  const db = getDb();
  for (const id of ids) {
    await db.update(schema.lessons).set({ applied: true }).where(eq(schema.lessons.id, id));
  }
}
