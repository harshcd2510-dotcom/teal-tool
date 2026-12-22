import Link from "next/link";
import { rescuePackage } from "@/app/rescue/actions";
import type { ChannelInsight, InsightTone } from "@/lib/insights/channel-insights";

const TONE_LABEL: Record<InsightTone, string> = {
  fix: "Fix",
  watch: "Watch",
  win: "Working",
  pattern: "Pattern",
};

export function InsightCard({ insight }: { insight: ChannelInsight }) {
  const { action } = insight;
  return (
    <li className={`insight is-${insight.tone}`}>
      <span className="insight-tone">{TONE_LABEL[insight.tone]}</span>
      <h3>{insight.title}</h3>
      {insight.body ? <p className="insight-body">{insight.body}</p> : null}
      {insight.videos?.length ? (
        <ul className="insight-videos">
          {insight.videos.map((title) => (
            <li key={title}>{title}</li>
          ))}
        </ul>
      ) : null}
      {insight.proof.length || action ? (
        <div className="insight-foot">
          <div className="insight-proof">
            {insight.proof.map((item) => (
              <span key={item}>{item}</span>
            ))}
          </div>
          {action?.kind === "rescue" ? (
            <form action={rescuePackage}>
              <input type="hidden" name="youtubeVideoId" value={action.youtubeVideoId} />
              <button className="btn-attention">{action.label} →</button>
            </form>
          ) : action ? (
            <Link href={action.href} className="link-quiet">
              {action.label} →
            </Link>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
