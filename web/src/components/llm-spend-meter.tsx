import { resetLlmSpendAction } from "@/app/settings/actions";
import { formatInr, type LlmSpendSnapshot } from "@/lib/llm/spend";

export function LlmSpendMeter({
  snapshot,
  allowReset = false,
}: {
  snapshot: LlmSpendSnapshot;
  allowReset?: boolean;
}) {
  const exhausted = snapshot.remainingInr <= 0 && !snapshot.override;
  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-5 space-y-2 text-xs">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-slate-400">Development Engine Spend</h2>
        <span className="text-xs text-emerald-400">
          {snapshot.override
            ? "● Budget Override Active"
            : `Cap: ${formatInr(snapshot.capInr)}`}
        </span>
      </div>
      <p className="text-sm font-semibold text-white">
        {formatInr(snapshot.spentInr)} spent across multi-engine routing.
        {exhausted
          ? " Cap reached — engines fall back to local templates until you reset."
          : ""}
      </p>
      <p className="text-xs text-slate-500">
        {snapshot.okCalls} billed call{snapshot.okCalls === 1 ? "" : "s"}
        {snapshot.last
          ? ` · last call ${snapshot.last.provider}/${snapshot.last.model} (${snapshot.last.task})`
          : ""}
      </p>
      {allowReset ? (
        <form action={resetLlmSpendAction} className="pt-2">
          <button className="text-xs text-[var(--accent-teal)] hover:text-red-300 underline">
            Reset development spend ledger
          </button>
        </form>
      ) : null}
    </section>
  );
}
