import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { catalogKey, resolveCatalogAttempt } from "./catalog-route.ts";
import {
  LAB_MODELS,
  MODEL_LAB_AUTO,
  labModelById,
  type LabModel,
  type LabOption,
} from "./models.ts";
import type { LlmRoute, RoutedLlmAttempt } from "./routes.ts";

/**
 * Developer Model Lab. Picks which model answers while we test and compare.
 *
 * Off in production unless TEAL_MODEL_LAB=1. When off, every call stays on
 * Auto and creators never see a model name (llm-router-bar.md).
 */
export function modelLabEnabled(): boolean {
  if (process.env.TEAL_MODEL_LAB?.trim() === "0") return false;
  return process.env.NODE_ENV === "development" || process.env.TEAL_MODEL_LAB?.trim() === "1";
}

function labFilePath(): string {
  return process.env.TEAL_MODEL_LAB_PATH?.trim() || join(process.cwd(), ".data", "model-lab.json");
}

/** The lab-wide pick. One setting for the whole app so Produce jobs follow it too. */
export function readLabChoice(): string {
  try {
    const raw = JSON.parse(readFileSync(labFilePath(), "utf8")) as { model?: unknown };
    if (typeof raw.model === "string" && (raw.model === MODEL_LAB_AUTO || labModelById(raw.model))) {
      return raw.model;
    }
  } catch {
    // No file yet → Auto.
  }
  return process.env.TEAL_MODEL_LAB_DEFAULT?.trim() || MODEL_LAB_AUTO;
}

export function writeLabChoice(id: string): string {
  const next = id === MODEL_LAB_AUTO || labModelById(id) ? id : MODEL_LAB_AUTO;
  const path = labFilePath();
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ model: next, at: new Date().toISOString() }));
  renameSync(tmp, path);
  return next;
}

/** What actually answered a call, so a thread can show it next to the reply. */
export type LabAnswer = {
  labId?: string;
  provider: string;
  model: string;
  ms: number;
  /** Set when the picked model failed and Auto answered instead. */
  labError?: string;
};

type LabStore = { modelId?: string; answers: LabAnswer[]; pendingError?: string };

const labStorage = new AsyncLocalStorage<LabStore>();

/**
 * Runs `fn` with a one-off model pick (Compare / "Ask again with…").
 * Returns what answered every LLM call made inside it.
 */
export async function runWithLabModel<T>(
  modelId: string | undefined,
  fn: () => Promise<T>,
): Promise<{ result: T; answers: LabAnswer[] }> {
  const store: LabStore = { modelId, answers: [] };
  const result = await labStorage.run(store, fn);
  return { result, answers: store.answers };
}

/** Lab model for this call, or null for Auto. */
export function activeLabModel(): LabModel | null {
  if (!modelLabEnabled()) return null;
  const id = labStorage.getStore()?.modelId ?? readLabChoice();
  if (!id || id === MODEL_LAB_AUTO) return null;
  return labModelById(id) ?? null;
}

export function noteLabAnswer(answer: Omit<LabAnswer, "labError">): void {
  const store = labStorage.getStore();
  if (!store) return;
  store.answers.push({ ...answer, labError: store.pendingError });
  store.pendingError = undefined;
}

export function noteLabFailure(message: string): void {
  const store = labStorage.getStore();
  if (store) store.pendingError = message;
}

export function labModelReady(model: LabModel): boolean {
  return catalogKey(model) != null;
}

export function labOptions(): LabOption[] {
  return LAB_MODELS.map((model) => ({
    id: model.id,
    label: model.label,
    blurb: model.blurb,
    ready: labModelReady(model),
  }));
}

export function resolveLabAttempt(model: LabModel, template: LlmRoute): RoutedLlmAttempt | null {
  return resolveCatalogAttempt(model, template, "lab");
}
