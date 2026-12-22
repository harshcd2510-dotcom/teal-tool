import Link from "next/link";

export function IdentityChip({
  ready,
  count,
  href = "/identity",
}: {
  ready: boolean;
  count: number;
  missing?: readonly string[];
  href?: string;
}) {
  // Three photos that aren't in use: not approved on the Face card, or face is off (here or for this Video).
  const text = ready
    ? "Face ready"
    : count >= 3
      ? "Face not in use"
      : count > 0
        ? `Face · ${count} of 3 photos`
        : "No face photos";

  return (
    <Link
      href={href}
      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1 text-xs font-semibold transition-all ${
        ready
          ? "border-[var(--border-subtle)] bg-[var(--accent-emerald-subtle)] text-[var(--accent-emerald)]"
          : "border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:border-[var(--border-medium)]"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${ready ? "bg-emerald-400" : "bg-slate-500"}`}
        aria-hidden
      />
      {text}
    </Link>
  );
}
