import Link from "next/link";
import { connectYouTube } from "@/app/actions";
import { ChannelDoctor } from "@/components/channel-doctor";
import { ChannelDoctorRoom } from "@/components/channel-doctor-room";
import {
  CHANNEL_DOCTOR_CTA,
  DOCTOR_PROMPT_MAX,
  SUGGESTED_DOCTOR_QUESTIONS,
} from "@/lib/channel-doctor/copy";
import type { DoctorMessageRecord, DoctorThreadSummary } from "@/lib/channel-doctor/types";
import type { DoctorLab } from "@/components/channel-doctor-thread";
import type { BestOffer } from "@/lib/llm/route-table";
import type { ContextChipOptions } from "@/lib/reference-library/context-pack";
import { youtubeConnectOffered } from "@/lib/youtube/connect-offer";

export function ChannelDoctorCard({
  hasChannel,
  placement = "home",
  messages = [],
  threadId = null,
  threads = [],
  initialPrompt = "",
  startFull = false,
  lab = null,
  best = null,
  publicChannelTitle = null,
  context = null,
}: {
  /** Context chip options for the Channel Doctor composer; null hides the chip. */
  context?: ContextChipOptions | null;
  hasChannel: boolean;
  /** Not connected, but My channels has a channel with public data: Channel Doctor talks from that. */
  publicChannelTitle?: string | null;
  placement?: "home" | "analytics";
  messages?: DoctorMessageRecord[];
  threadId?: string | null;
  threads?: DoctorThreadSummary[];
  initialPrompt?: string;
  startFull?: boolean;
  lab?: DoctorLab;
  best?: BestOffer | null;
}) {
  const publicOnly = !hasChannel && Boolean(publicChannelTitle);
  const canAsk = hasChannel || publicOnly;
  // Until Google approves the OAuth verification, Teal never asks for Connect YouTube.
  const offerConnect = youtubeConnectOffered();
  if (placement === "analytics" && canAsk) {
    return (
      <>
        {publicOnly && offerConnect ? (
          <form action={connectYouTube} className="doctor-public-note text-sm text-[var(--text-secondary)] flex flex-wrap items-center gap-3 mb-3">
            <span>
              Reading <strong>{publicChannelTitle}</strong> from its public uploads. Connect YouTube to add CTR and retention.
            </span>
            <button className="link-quiet">Connect YouTube →</button>
          </form>
        ) : publicOnly ? (
          <p className="doctor-public-note text-sm text-[var(--text-secondary)] mb-3">
            Reading <strong>{publicChannelTitle}</strong> from its public uploads.
          </p>
        ) : null}
      <ChannelDoctorRoom
        messages={messages}
        threadId={threadId}
        threads={threads}
        initialPrompt={initialPrompt}
        startFull={startFull}
        lab={lab}
        best={best}
        context={context}
      />
      </>
    );
  }
  return (
    <section
      id="channel-doctor"
      className="doctor-card teal-card is-home has-grain"
    >
      <div className="teal-card-hero">
        <span className="doctor-avatar">
          <ChannelDoctor size={64} />
        </span>
        <div className="doctor-intro">
          <span className="doctor-badge">Channel Doctor · experimental</span>
          <h2 className="teal-card-name">
            Doctor <span>Teal</span>
          </h2>
          <p>
            {hasChannel
              ? "Ask anything about your channel — growth, packaging, what to make next."
              : publicOnly
                ? `Ask about ${publicChannelTitle} — Channel Doctor reads its public uploads.${offerConnect ? " Connect YouTube for CTR and retention." : ""}`
                : offerConnect
                  ? "Connect YouTube and Channel Doctor can talk about your channel."
                  : "Add your channel and Channel Doctor will tell you what’s working and what to fix."}
          </p>
        </div>
      </div>

      {canAsk ? (
        <div className="doctor-ask">
          <form action="/analytics" method="get" className="doctor-ask-bar">
            <label className="sr-only" htmlFor="doctor-q">
              {CHANNEL_DOCTOR_CTA}
            </label>
            <input
              id="doctor-q"
              name="q"
              maxLength={DOCTOR_PROMPT_MAX}
              placeholder="Why am I not growing?"
              autoComplete="off"
            />
            <button className="btn-primary">{CHANNEL_DOCTOR_CTA} →</button>
          </form>
          <div className="doctor-suggest">
            {[1, 2, 5].map((i) => SUGGESTED_DOCTOR_QUESTIONS[i]).map((question) => (
              <Link
                key={question}
                href={`/analytics?q=${encodeURIComponent(question)}#channel-doctor`}
              >
                {question}
              </Link>
            ))}
          </div>
        </div>
      ) : offerConnect ? (
        <form action={connectYouTube} className="doctor-connect">
          <button className="btn-primary">Connect YouTube →</button>
        </form>
      ) : (
        <div className="doctor-connect">
          <Link href="/library" className="btn-primary">
            Add your channel →
          </Link>
        </div>
      )}
    </section>
  );
}
