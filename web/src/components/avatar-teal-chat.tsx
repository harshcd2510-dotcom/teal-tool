"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { answerAvatarTeal, markChannelStepAnsweredAction } from "@/app/identity/avatar-actions";
import { searchChannelsAction, trackChannelByIdAction } from "@/app/library/actions";
import {
  CHANNEL_NOT_FOUND,
  CHANNEL_PASTE_AGAIN,
  CHANNEL_SKIPPED,
  channelAddedReply,
  channelStepFor,
} from "@/lib/identity/avatar-teal/plan";
import { compactCount } from "@/lib/reference-library/collection-view";
import type { ChannelSearchResult } from "@/lib/reference-library/types";
import { AvatarTeal } from "@/components/avatar-teal";
import { ChatMarkdown } from "@/components/chat-markdown";

type Step = { id: string; ask: string; chips?: readonly string[]; multi?: boolean; placeholder?: string };
type Line = { id: number; role: "teal" | "user"; text: string };

const CHANNEL_MESSAGES: Record<string, string> = {
  capped: "No name searches left today. Paste the channel link or @handle instead.",
  resting: "Name search is busy today. Paste the channel link or @handle instead.",
  unavailable: "I can’t look channels up right now. You can add yours later in Library → My channels.",
  signed_out: "Sign in first.",
};

export function AvatarTealChat({
  intro,
  firstStep,
  initialProgress,
  channel = null,
}: {
  intro: string;
  firstStep: Step | null;
  initialProgress: { done: number; total: number };
  /**
   * For the "Which channel is yours?" step; null leaves it out. `answered`: this account already
   * answered or skipped it (asked once per account, on any browser).
   */
  channel?: { connectedTitle: string | null; myChannelsCount: number; answered: boolean } | null;
}) {
  const channelStep = channel ? channelStepFor(channel) : null;
  // null = not started (use channelStep), "done" = finished or not needed.
  const [channelPhase, setChannelPhase] = useState<null | "paste" | "pick" | "done">(null);
  const phase = channelPhase ?? (channelStep ? (channelStep.kind === "confirm" ? "confirm" : "paste") : "done");
  const [candidates, setCandidates] = useState<ChannelSearchResult[]>([]);
  // Until the creator toggles it, the card opens while something is left to ask.
  const [openChoice, setOpen] = useState<boolean | null>(null);
  const open = openChoice ?? (initialProgress.done < initialProgress.total || Boolean(channelStep));
  const [step, setStep] = useState<Step | null>(firstStep);
  const [lines, setLines] = useState<Line[]>(() => [{ id: 0, role: "teal", text: intro }]);
  const channelAsking = phase !== "done";
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [progress, setProgress] = useState(initialProgress);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const logRef = useRef<HTMLOListElement>(null);
  const nextId = useRef(2);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [lines.length, pending]);

  function push(role: Line["role"], text: string) {
    setLines((prev) => [...prev, { id: nextId.current++, role, text }]);
  }

  /** The opening question is drawn from props until the first answer; then it joins the log for good. */
  function freezeOpening() {
    if (channelPhase !== null) return;
    setLines((prev) => [prev[0]!, ...opening, ...prev.slice(1)]);
  }

  function finishChannel(reply: string | null) {
    void markChannelStepAnsweredAction();
    setChannelPhase("done");
    setCandidates([]);
    if (reply) push("teal", reply);
    if (step) push("teal", step.ask);
  }

  function findChannel(query: string) {
    const q = query.trim();
    if (!q || pending) return;
    push("user", q);
    setDraft("");
    setError(null);
    startTransition(async () => {
      const out = await searchChannelsAction(q);
      if (out.status !== "ok") {
        push("teal", CHANNEL_MESSAGES[out.status] ?? CHANNEL_NOT_FOUND);
        return;
      }
      if (out.results.length === 0) {
        push("teal", CHANNEL_NOT_FOUND);
        return;
      }
      setCandidates(out.results.slice(0, 3));
      setChannelPhase("pick");
      push("teal", out.results.length === 1 ? "Is this you?" : "Which one is you?");
    });
  }

  function pickChannel(result: ChannelSearchResult) {
    if (pending) return;
    push("user", result.title);
    startTransition(async () => {
      const out = await trackChannelByIdAction({ collectionId: "my_channels", youtubeId: result.youtubeId });
      if (!out.ok) {
        setError(out.error ?? "Couldn’t add that channel.");
        return;
      }
      finishChannel(channelAddedReply(result.title));
    });
  }

  function send(answer: string, opts: { viaChip?: boolean; skip?: boolean } = {}) {
    if (!step || pending) return;
    const current = step;
    if (!opts.skip && !answer.trim()) return;
    push("user", opts.skip ? "Skip" : answer.trim());
    setDraft("");
    setPicked([]);
    setError(null);
    startTransition(async () => {
      const result = await answerAvatarTeal({
        stepId: current.id,
        answer,
        viaChip: opts.viaChip,
        skip: opts.skip,
        skipped,
      });
      if ("error" in result) {
        setError(result.error);
        return;
      }
      if (opts.skip) setSkipped((prev) => [...prev, current.id]);
      setProgress(result.progress);
      const savedNote = result.saved.length > 1 ? `\n\n_Saved: ${result.saved.join(", ")}_` : "";
      push("teal", `${result.reply}${savedNote}`);
      if (result.next) push("teal", result.next.ask);
      setStep(result.next);
    });
  }

  function restart() {
    setChannelPhase("done");
    setSkipped([]);
    setLines([{ id: nextId.current++, role: "teal", text: "Let’s run through it again — I’ll only ask what’s still empty." }]);
    startTransition(async () => {
      const result = await answerAvatarTeal({ stepId: "", answer: "", resume: true });
      if ("error" in result) return setError(result.error);
      setProgress(result.progress);
      if (result.reply) push("teal", result.reply);
      if (result.next) push("teal", result.next.ask);
      setStep(result.next);
    });
  }

  const pct = Math.round((progress.done / Math.max(1, progress.total)) * 100);
  // The opening question follows the intro: the channel step when it applies, else the first field.
  const opening: Line[] =
    channelPhase !== null
      ? []
      : channelStep
        ? [{ id: -1, role: "teal", text: channelStep.ask }]
        : firstStep
          ? [{ id: -1, role: "teal", text: firstStep.ask }]
          : [];
  const shownLines = channelPhase !== null ? lines : [...lines.slice(0, 1), ...opening, ...lines.slice(1)];

  return (
    <section className="avatar-card teal-card has-grain" aria-label="Avatar Teal">
      <div className="avatar-hero">
        <span className="avatar-portrait">
          <AvatarTeal size={64} />
        </span>
        <div className="avatar-intro">
          <span className="avatar-badge">Identity guide</span>
          <h2 className="avatar-name teal-card-name">
            Avatar <span>Teal</span>
          </h2>
          <div className="avatar-progress" aria-label={`${progress.done} of ${progress.total} answered`}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <p className="avatar-progress-label">
            {progress.done === progress.total ? "All set" : `${progress.done} of ${progress.total} answered`}
          </p>
        </div>
        <button type="button" className="avatar-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Hide" : progress.done === progress.total ? "Chat again" : "Continue →"}
        </button>
      </div>

      {open ? (
        <div className="avatar-thread">
          <ol className="avatar-log" ref={logRef} aria-live="polite">
            {shownLines.map((line) => (
              <li key={line.id} data-role={line.role === "user" ? "user" : "teal"} className="avatar-msg">
                <div className="chat-bubble">
                  <span className="sr-only">{line.role === "user" ? "You: " : "Avatar Teal: "}</span>
                  {line.role === "user" ? <p>{line.text}</p> : <ChatMarkdown text={line.text} />}
                </div>
              </li>
            ))}
            {pending ? (
              <li data-role="teal" className="avatar-msg is-typing">
                <div className="chat-bubble" aria-label="Avatar Teal is typing">
                  <span className="typing-dots"><i /><i /><i /></span>
                </div>
              </li>
            ) : null}
          </ol>

          {channelAsking ? (
            <div className="avatar-compose">
              {phase === "confirm" ? (
                <div className="avatar-chips">
                  <button
                    type="button"
                    className="avatar-chip"
                    disabled={pending}
                    onClick={() => {
                      freezeOpening();
                      push("user", "Yes");
                      finishChannel("Perfect — that’s the one Teal reads.");
                    }}
                  >
                    Yes, that’s me
                  </button>
                  <button
                    type="button"
                    className="avatar-chip"
                    disabled={pending}
                    onClick={() => {
                      freezeOpening();
                      push("user", "No");
                      push("teal", CHANNEL_PASTE_AGAIN);
                      setChannelPhase("paste");
                    }}
                  >
                    No, it’s another channel
                  </button>
                </div>
              ) : null}
              {phase === "pick" ? (
                <div className="avatar-chips">
                  {candidates.map((result) => {
                    const subs = compactCount(result.subscriberCount);
                    return (
                      <button
                        key={result.youtubeId}
                        type="button"
                        className="avatar-chip avatar-channel-pick"
                        disabled={pending}
                        onClick={() => pickChannel(result)}
                      >
                        {result.thumbUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img referrerPolicy="no-referrer" src={result.thumbUrl} alt="" className="h-6 w-6 rounded-full object-cover" />
                        ) : null}
                        <strong>{result.title}</strong>
                        {subs ? <span className="text-[var(--text-secondary)]"> · {subs} subs</span> : null}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className="avatar-chip"
                    disabled={pending}
                    onClick={() => {
                      setCandidates([]);
                      push("user", "None of these");
                      push("teal", CHANNEL_PASTE_AGAIN);
                      setChannelPhase("paste");
                    }}
                  >
                    None of these
                  </button>
                </div>
              ) : null}
              {phase !== "confirm" ? (
                <form
                  className="avatar-input"
                  onSubmit={(event) => {
                    event.preventDefault();
                    freezeOpening();
                    if (channelPhase === null) setChannelPhase("paste");
                    findChannel(draft);
                  }}
                >
                  <input
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    placeholder="youtube.com/@yourchannel or @handle"
                    maxLength={200}
                    aria-label="Your channel link or @handle"
                    disabled={pending}
                  />
                  <button
                    type="button"
                    className="avatar-skip"
                    disabled={pending}
                    onClick={() => {
                      freezeOpening();
                      push("user", "Skip");
                      finishChannel(CHANNEL_SKIPPED);
                    }}
                  >
                    Skip
                  </button>
                  <button type="submit" className="btn-primary" disabled={pending || !draft.trim()}>
                    Find
                  </button>
                </form>
              ) : null}
            </div>
          ) : step ? (
            <div className="avatar-compose">
              {step.chips ? (
                <div className="avatar-chips">
                  {step.chips.map((chip) => {
                    const on = picked.includes(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        className="avatar-chip"
                        aria-pressed={step.multi ? on : undefined}
                        disabled={pending}
                        onClick={() => {
                          if (!step.multi) return send(chip, { viaChip: true });
                          setPicked(on ? picked.filter((item) => item !== chip) : [...picked, chip]);
                        }}
                      >
                        {chip}
                      </button>
                    );
                  })}
                  {step.multi && picked.length > 0 ? (
                    <button
                      type="button"
                      className="btn-primary avatar-chip-done"
                      disabled={pending}
                      onClick={() => send([...picked, ...(draft.trim() ? [draft.trim()] : [])].join(", "), { viaChip: !draft.trim() })}
                    >
                      Done →
                    </button>
                  ) : null}
                </div>
              ) : null}
              <form
                className="avatar-input"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (step.multi && picked.length > 0) send([...picked, draft.trim()].filter(Boolean).join(", "));
                  else send(draft);
                }}
              >
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder={step.placeholder ?? (step.chips ? "Or type your own…" : "Type your answer…")}
                  maxLength={1000}
                  aria-label={step.ask}
                  disabled={pending}
                />
                <button type="button" className="avatar-skip" onClick={() => send("", { skip: true })} disabled={pending}>
                  Skip
                </button>
                <button type="submit" className="btn-primary" disabled={pending || (!draft.trim() && picked.length === 0)}>
                  Send
                </button>
              </form>
            </div>
          ) : (
            <div className="avatar-compose is-done">
              <button type="button" className="btn-secondary" onClick={restart} disabled={pending}>
                Fill in what’s missing
              </button>
            </div>
          )}
          {error ? <p role="status" className="text-sm text-[var(--accent-red)]">{error}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
