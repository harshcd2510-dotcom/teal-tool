"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import {
  askOnVideo,
  undoLastAsk,
  type AskState,
} from "@/app/videos/ask-actions";
import { TealMark } from "@/components/brand-mark";
import { Tip } from "@/components/help/tip";
import { WORKSPACE_HELP } from "@/lib/help/copy";
import { askTealLabel, askTealPlaceholder } from "@/lib/ask-teal";
import type { BestOffer } from "@/lib/llm/route-table";
import { BestChip } from "@/components/best-toggle";
import { ChannelContextChip, ChannelContextFields, useChannelContext } from "@/components/context-chip";
import { PlusMenu } from "@/components/plus-menu";
import type { ContextChipOptions } from "@/lib/reference-library/context-pack";

const TAB_SUGGESTIONS: Record<string, string[]> = {
  thumbnail: [
    "Make the titles punchier",
    "Less clickbait, more clarity",
    "Make the promise more concrete",
    "Simplify the thumbnail text",
  ],
  script: [
    "Sharpen the hook",
    "Make it more conversational",
    "Make the stakes clearer",
    "Cut the opening by 25%",
  ],
  research: [
    "Find a sharper angle",
    "What are similar videos missing?",
    "Add stronger evidence",
    "Tighten the promise",
  ],
  edit: [
    "Make it easy to shoot alone",
    "Add more motion and zooms",
    "Simplify the B-roll",
    "Suggest a screen-recording checklist",
  ],
  kit: [
    "Improve the description for search",
    "Clean up the chapters",
    "Suggest stronger tags",
    "Draft a community post",
  ],
  rescue: [
    "Make the promise more concrete",
    "Less clickbait title",
    "Punchier packaging for browse",
    "Simplify text overlay on the recommended thumb",
  ],
};

const DEFAULT_SUGGESTIONS = [
  "Make the title punchier",
  "Sharpen the hook",
  "Make it more conversational",
];

const STAGE_INTRO: Record<string, string> = {
  research: "I’ve read the whole Video. Want a sharper angle or stronger proof?",
  thumbnail: "I’ve read the whole Video. What should the titles and thumbnails do better?",
  script: "I’ve read the whole Video. Tell me what to change in the script.",
  edit: "I’ve read the whole Video. How should we shoot and cut it?",
  kit: "I’ve read the whole Video. What should the title, description or tags do better?",
  rescue: "Let’s give this upload a better package. What should change?",
};

type Line = { id: number; role: "you" | "teal"; text: string; tone?: "ok" | "error" };

export const ASK_TEAL_OPEN_EVENT = "ask-teal:open";

export function AskPanel({
  videoId,
  llmReady,
  currentTab = "workspace",
  videoKind = "standard",
  stageLocked = false,
  initialPrompt = "",
  best = null,
  context = null,
}: {
  /** Context chip options; null hides the chip. */
  context?: ContextChipOptions | null;
  videoId: string;
  llmReady: boolean;
  /** Best · 2 toggle; null hides it. */
  best?: BestOffer | null;
  currentTab?: string;
  videoKind?: "standard" | "rescue";
  stageLocked?: boolean;
  initialPrompt?: string;
}) {
  const [bestOn, setBestOn] = useState(false);
  const channelContext = useChannelContext({ collections: context?.collections ?? [], channels: context?.channels ?? [], recent: context?.recent ?? [] });
  // Closed on arrival; a cross-stage handoff (initialPrompt) opens it.
  const [open, setOpen] = useState(Boolean(initialPrompt));
  const [draft, setDraft] = useState(initialPrompt);
  const [log, setLog] = useState<Line[]>([]);
  const nextId = useRef(1);
  const panelRef = useRef<HTMLElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const logRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const push = (role: Line["role"], text: string, tone?: Line["tone"]) =>
    setLog((prev) => [...prev, { id: nextId.current++, role, text, tone }]);

  const [state, formAction, pending] = useActionState<AskState, FormData>(
    async (prev, formData) => {
      const prompt = String(formData.get("prompt") ?? "");
      if (!formData.get("applyStage")) push("you", prompt);
      const result = await askOnVideo(prev, formData);
      if (result?.keepPrompt || result?.error) setDraft(prompt);
      else if (result?.ok) setDraft("");
      // Best is a per-edit choice: it switches back off once an edit lands.
      if (result?.ok) setBestOn(false);
      if (result?.ok) push("teal", result.ok, "ok");
      else if (result?.error) push("teal", result.error, "error");
      return result;
    },
    null,
  );
  const [undoState, undoAction, undoPending] = useActionState(
    async (prev: AskState, formData: FormData) => {
      const result = await undoLastAsk(prev, formData);
      if (result?.ok) push("teal", result.ok, "ok");
      else if (result?.error) push("teal", result.error, "error");
      return result;
    },
    null as AskState,
  );

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(ASK_TEAL_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(ASK_TEAL_OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        requestAnimationFrame(() => fabRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    const node = logRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [log.length, pending]);

  const tabKey = currentTab.toLowerCase();
  const suggestions = TAB_SUGGESTIONS[tabKey] ?? DEFAULT_SUGGESTIONS;
  const stageName = askTealLabel(currentTab).replace(/^Ask Teal · /, "");
  const hidden = (
    <>
      <input type="hidden" name="videoId" value={videoId} />
      <input type="hidden" name="tab" value={currentTab} />
      <input type="hidden" name="videoKind" value={videoKind} />
    </>
  );

  if (!open) {
    return (
      <Tip text={WORKSPACE_HELP.askTeal}>
      <button
        type="button"
        ref={fabRef}
        onClick={() => setOpen(true)}
        aria-expanded={false}
        className="ask-fab"
      >
        <span className="ask-fab-mark" aria-hidden="true">
          <TealMark size={22} />
        </span>
        <span className="ask-fab-text">
          <b>Ask Teal</b>
          <small>{stageName}</small>
        </span>
      </button>
      </Tip>
    );
  }

  const offer = state?.best ?? best;
  const showProposal =
    state?.proposal &&
    state.proposal.fromStage === tabKey &&
    state.proposal.videoId === videoId;

  return (
    <aside ref={panelRef} className="ask-drawer" aria-label={askTealLabel(currentTab)}>
      <header className="ask-drawer-head">
        <span className="ask-fab-mark" aria-hidden="true">
          <TealMark size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <h2>Ask Teal</h2>
          <p>Changes land in {stageName}</p>
        </div>
        <button
          type="button"
          className="ask-close"
          onClick={() => setOpen(false)}
          aria-label="Close Ask Teal"
          title="Close (Esc)"
        >
          ×
        </button>
      </header>

      <ol className="ask-log" ref={logRef} aria-live="polite">
        <li className="ask-line is-teal">
          <p>{STAGE_INTRO[tabKey] ?? "I’ve read the whole Video. What should we change?"}</p>
          {!llmReady ? <small>Some Teal-assisted changes are unavailable right now.</small> : null}
          {stageLocked ? <small>This stage is still building. Ask unlocks when it’s ready.</small> : null}
        </li>
        {log.map((line) => (
          <li
            key={line.id}
            className={`ask-line ${line.role === "you" ? "is-you" : "is-teal"}${line.tone === "error" ? " is-error" : ""}`}
          >
            <p>{line.text}</p>
          </li>
        ))}
        {pending ? (
          <li className="ask-line is-teal" aria-label="Teal is working">
            <span className="typing-dots"><i /><i /><i /></span>
          </li>
        ) : null}
        {showProposal ? (
          <li className="ask-line is-teal is-proposal" data-testid="ask-cross-stage-proposal">
            <p>{state!.proposal!.message}</p>
            <div className="ask-proposal-actions">
              <Link href={state!.proposal!.openHref} className="btn-ghost">
                {state!.proposal!.openLabel}
              </Link>
              <form action={formAction}>
                {hidden}
                <input type="hidden" name="prompt" value={state!.proposal!.prompt} />
                <input type="hidden" name="applyStage" value={state!.proposal!.toStage} />
                <button disabled={pending} className="btn-primary">
                  {state!.proposal!.applyLabel}
                </button>
              </form>
            </div>
          </li>
        ) : null}
      </ol>

      <div className="ask-foot">
        {state?.canUndo && !undoState?.ok ? (
          <form action={undoAction}>
            <input type="hidden" name="videoId" value={videoId} />
            <button disabled={pending || undoPending} className="ask-undo">
              ↶ Undo last change
            </button>
          </form>
        ) : null}
        {log.length === 0 ? (
          <div className="ask-chips">
            {suggestions.map((item) => (
              <button
                key={item}
                type="button"
                disabled={pending || stageLocked}
                onClick={() => {
                  setDraft(item);
                  requestAnimationFrame(() => formRef.current?.requestSubmit());
                }}
              >
                {item}
              </button>
            ))}
          </div>
        ) : null}
        {(context && !channelContext.isDefault) || (bestOn && offer?.state === "ready") ? (
          <div className="ask-context">
            {context ? <ChannelContextChip context={channelContext} /> : null}
            <BestChip offer={offer} on={bestOn} onChange={setBestOn} />
          </div>
        ) : null}
        <form action={formAction} ref={formRef} className="ask-compose" id={`ask-${videoId}`}>
          {hidden}
          {context ? <ChannelContextFields context={channelContext} /> : null}
          <PlusMenu
            id={`ask-menu-${videoId}`}
            context={context ? channelContext : null}
            best={offer}
            bestOn={bestOn}
            onBest={setBestOn}
          />
          <textarea
            ref={inputRef}
            rows={2}
            aria-label="Ask Teal request"
            name="prompt"
            required
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && draft.trim()) {
                event.preventDefault();
                formRef.current?.requestSubmit();
              }
            }}
            placeholder={askTealPlaceholder(currentTab)}
          />
          <button
            disabled={pending || stageLocked || !draft.trim()}
            aria-label="Send to Ask Teal"
            className="ask-send"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        </form>
      </div>
    </aside>
  );
}
