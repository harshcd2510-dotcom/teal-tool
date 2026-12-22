import Link from "next/link";
import { rescuePackage } from "@/app/rescue/actions";
import type { IntelligenceRecommendation } from "@/lib/intelligence/types";

type Stat = { value: string; label: string; compare: string };

/** Evidence arrives as `hold=91% vs peer median 46%`-style strings. */
function readEvidence(evidence: string[]) {
  const stats: Stat[] = [];
  const meta: string[] = [];
  for (const ev of evidence) {
    const m = ev.match(/^(hold|views)=(\S+) vs peer median (\S+)/);
    if (m) {
      stats.push({
        value: m[2],
        label: m[1] === "hold" ? "watched" : "views",
        compare: m[3],
      });
      continue;
    }
    if (ev.startsWith("format=")) meta.push(ev.slice(7));
    else if (ev.startsWith("comparable n="))
      meta.push(`vs ${ev.slice(13)} similar videos`);
    else meta.push(ev);
  }
  return { stats, meta };
}

export function HomeSuggestions({
  items,
}: {
  items: IntelligenceRecommendation[];
}) {
  if (items.length === 0) return null;

  return (
    <section className="space-y-4 pt-4">
      <h2 className="text-lg font-bold">Next up</h2>

      <div className="grid gap-5 sm:grid-cols-2">
        {items.map((item) => {
          const isRescue = item.kind === "rescue" && item.youtubeVideoId;
          const { stats, meta } = readEvidence(item.evidence);
          return (
            <div
              key={`${item.kind}:${item.youtubeVideoId ?? item.claimIds.join(":")}`}
              className={`suggestion-card${isRescue ? " is-rescue" : ""}`}
            >
              <div className="space-y-3">
                <span className="suggestion-badge">
                  {isRescue ? "Needs a better package" : "YouTube craft"}
                </span>
                <h3>{item.title}</h3>
                <p className="body">{item.body}</p>
                {stats.length > 0 ? (
                  <div className="stat-row pt-1">
                    {stats.map((stat) => (
                      <div key={stat.label} className="stat">
                        <b>
                          {stat.value}
                          <small>/ {stat.compare}</small>
                        </b>
                        <span>{stat.label} · you / typical</span>
                      </div>
                    ))}
                  </div>
                ) : null}
                {meta.length > 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    {meta.join(" · ")}
                  </p>
                ) : null}
              </div>

              {isRescue ? (
                <form action={rescuePackage}>
                  <input
                    type="hidden"
                    name="youtubeVideoId"
                    value={item.youtubeVideoId!}
                  />
                  <button className="btn-attention w-full">
                    Fix the packaging →
                  </button>
                </form>
              ) : (
                <Link href="/analytics" className="link-quiet">
                  See why →
                </Link>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
