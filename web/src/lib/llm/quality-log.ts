import { AsyncLocalStorage } from "node:async_hooks";
import type { LlmTask } from "./types.ts";

/**
 * What happened to each model answer inside one unit of work (a Produce stage, a Tools run):
 * accepted as written, repaired after a shape miss, improved after a quality check, kept with
 * issues the fix-up could not clear, or replaced by a template. The runner reads it to record
 * whether the creator got Teal's work or a template, so the fallback rate is never invisible.
 */

export type QualityOutcome = "ok" | "repaired" | "improved" | "kept_with_issues" | "template";

export type QualityEvent = {
  task: LlmTask;
  schemaName: string;
  outcome: QualityOutcome;
  /** Quality issues the draft had (improved / kept_with_issues), or why a template was used. */
  issues: string[];
};

const storage = new AsyncLocalStorage<QualityEvent[]>();

export function noteQuality(event: QualityEvent): void {
  storage.getStore()?.push({ ...event, issues: event.issues.slice(0, 6) });
  if (event.outcome === "template" || event.outcome === "kept_with_issues") {
    console.warn(`[quality] ${event.task}/${event.schemaName}: ${event.outcome}${event.issues.length ? ` (${event.issues.slice(0, 3).join("; ")})` : ""}`);
  }
}

/** Runs `fn` and returns what the model calls inside it produced. Nested scopes see only their own events. */
export async function withQualityLog<T>(fn: () => Promise<T>): Promise<{ value: T; events: QualityEvent[] }> {
  const events: QualityEvent[] = [];
  const value = await storage.run(events, fn);
  return { value, events };
}

export type StageQuality = {
  /** "template" when any producer in the stage fell back to a template. */
  source: "teal" | "template";
  /** Answers Teal repaired or improved before saving. */
  fixes: number;
  /** Short notes for the team: why a template was used, or issues left in the draft. */
  notes: string[];
};

export function summarizeQuality(events: QualityEvent[]): StageQuality | null {
  if (events.length === 0) return null;
  const template = events.filter((event) => event.outcome === "template");
  const left = events.filter((event) => event.outcome === "kept_with_issues");
  const notes = [
    ...template.map((event) => `${event.schemaName}: template${event.issues[0] ? ` (${event.issues[0]})` : ""}`),
    ...left.flatMap((event) => event.issues.slice(0, 2).map((issue) => `${event.schemaName}: ${issue}`)),
  ].slice(0, 6);
  return {
    source: template.length > 0 ? "template" : "teal",
    fixes: events.filter((event) => event.outcome === "repaired" || event.outcome === "improved").length,
    notes,
  };
}
