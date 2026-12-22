import { setBestThumbDefault } from "@/app/videos/actions";
import type { UsageView } from "@/lib/metering/usage-view";
import { BEST_THUMB_CREDITS } from "@/lib/renderers/image-models";

const PLAN_LABEL = { starter: "Starter", pro: "Pro", premium: "Premium" } as const;

function Meter({ label, pct }: { label: string; pct: number }) {
  return (
    <div className="usage-meter">
      <span className="set-label">{label}</span>
      <div className="usage-bar" role="img" aria-label={`${label}: ${pct}% left`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <span className="usage-pct">{pct}% left</span>
    </div>
  );
}

/** `bestThumb`: whether new packages include a best thumbnail (undefined hides the switch). */
export function UsageOverview({ view, bestThumb }: { view: UsageView; bestThumb?: boolean }) {
  return (
    <section className="set-group">
      <h2>Usage · {PLAN_LABEL[view.plan]}</h2>
      <Meter label="Today" pct={view.dayLeftPct} />
      <Meter label="This month" pct={view.monthLeftPct} />
      <div className="set-row">
        <span className="set-label">Premium credits</span>
        <span className="usage-credits">
          {view.credits.left} <small>of {view.credits.granted}</small>
        </span>
      </div>
      {view.credits.bought > 0 ? (
        <div className="set-row">
          <span className="set-label">
            Bought credits
            <small>Used after plan credits</small>
          </span>
          <span className="usage-credits">{view.credits.bought}</span>
        </div>
      ) : null}
      {bestThumb !== undefined ? (
        <form action={setBestThumbDefault} className="set-row">
          <input type="hidden" name="value" value={bestThumb ? "false" : "true"} />
          <span className="set-label">
            Best thumbnail in every package
            <small>{BEST_THUMB_CREDITS} credits each</small>
          </span>
          <button
            role="switch"
            aria-checked={bestThumb}
            aria-label="Best thumbnail in every package"
            className="switch-btn"
          >
            <span className="switch" aria-hidden="true" />
          </button>
        </form>
      ) : null}
      {view.sections.length > 0 ? (
        <ul className="usage-cards">
          {view.sections.map((s) => (
            <li key={s.id}>
              <span>{s.label}</span>
              <strong>{s.pctOfMonth}%</strong>
              <small>of this month</small>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
