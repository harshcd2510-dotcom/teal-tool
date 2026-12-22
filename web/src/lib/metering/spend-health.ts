/**
 * Per-model / per-task AI call health from ai_spend_events.
 * Numbers only: no notes, no user ids, no personal data.
 */

export type SpendEventInput = {
  provider: string;
  model: string;
  task: string;
  status: string;
  estimatedMicros: number;
  actualMicros: number | null;
};

export type SpendHealthRow = {
  provider: string;
  model: string;
  task: string;
  calls: number;
  ok: number;
  error: number;
  blocked: number;
  reserved: number;
  /** error ÷ (ok + error) as one decimal percent; null when the denominator is 0. */
  errorPct: number | null;
  actualMicros: number;
  estimatedMicros: number;
};

export const DEFAULT_SPEND_HEALTH_DAYS = 7;
const DAYS_ARG = /^\d+$/;

export function parseDaysArg(argv: string[]): number {
  const i = argv.indexOf("--days");
  if (i < 0) return DEFAULT_SPEND_HEALTH_DAYS;
  const value = argv[i + 1];
  if (!value || !DAYS_ARG.test(value)) {
    throw new Error("Usage: --days N  (positive integer, default 7)");
  }
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1) {
    throw new Error("Usage: --days N  (positive integer, default 7)");
  }
  return days;
}

export function formatUsd(micros: number): string {
  return (micros / 1_000_000).toFixed(4);
}

export function formatErrorPct(pct: number | null): string {
  return pct === null ? "–" : pct.toFixed(1);
}

export function rollupSpendHealth(events: SpendEventInput[]): SpendHealthRow[] {
  const grouped = new Map<string, SpendHealthRow>();
  for (const event of events) {
    const key = `${event.provider}\0${event.model}\0${event.task}`;
    const row = grouped.get(key) ?? {
      provider: event.provider,
      model: event.model,
      task: event.task,
      calls: 0,
      ok: 0,
      error: 0,
      blocked: 0,
      reserved: 0,
      errorPct: null,
      actualMicros: 0,
      estimatedMicros: 0,
    };
    row.calls += 1;
    if (event.status === "ok") row.ok += 1;
    else if (event.status === "error") row.error += 1;
    else if (event.status === "blocked") row.blocked += 1;
    else if (event.status === "reserved") row.reserved += 1;
    row.estimatedMicros += event.estimatedMicros;
    row.actualMicros += event.actualMicros ?? 0;
    grouped.set(key, row);
  }
  const rows = [...grouped.values()];
  for (const row of rows) {
    const denom = row.ok + row.error;
    row.errorPct = denom === 0 ? null : Number(((row.error / denom) * 100).toFixed(1));
  }
  return rows.sort((a, b) => {
    const pctA = a.errorPct ?? -1;
    const pctB = b.errorPct ?? -1;
    return pctB - pctA || b.calls - a.calls || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model) || a.task.localeCompare(b.task);
  });
}

const COLS = [
  "provider",
  "model",
  "task",
  "calls",
  "ok",
  "error",
  "blocked",
  "reserved",
  "error %",
  "actual USD",
  "estimated USD",
] as const;

export function formatSpendHealthTable(rows: SpendHealthRow[]): string {
  const body = rows.map((row) => [
    row.provider,
    row.model,
    row.task,
    String(row.calls),
    String(row.ok),
    String(row.error),
    String(row.blocked),
    String(row.reserved),
    formatErrorPct(row.errorPct),
    formatUsd(row.actualMicros),
    formatUsd(row.estimatedMicros),
  ]);
  const widths = COLS.map((h, i) => Math.max(h.length, ...body.map((line) => line[i].length)));
  const fmt = (cells: string[]) =>
    cells.map((c, i) => (i < 3 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("  ");
  return [fmt([...COLS]), ...body.map(fmt)].join("\n");
}
