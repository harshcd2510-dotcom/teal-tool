"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { askChannelDoctor, type DoctorAskState } from "@/app/analytics/doctor-actions";
import { ChannelContextChip, ChannelContextFields, useChannelContext } from "@/components/context-chip";
import { Chip, MenuItem } from "@/components/composer-parts";
import { PlusMenu } from "@/components/plus-menu";
import type { ContextChipOptions } from "@/lib/reference-library/context-pack";
import { ChatMarkdown } from "@/components/chat-markdown";
import { ChannelDoctor } from "@/components/channel-doctor";
import {
  DOCTOR_ATTACH_ACCEPT,
  DOCTOR_ATTACH_MAX_FILES,
  CHANNEL_DOCTOR_CTA,
  DOCTOR_PROMPT_MAX,
  DOCTOR_THINKING,
  SUGGESTED_DOCTOR_QUESTIONS,
} from "@/lib/channel-doctor/copy";
import type { DoctorMessageRecord } from "@/lib/channel-doctor/types";
import type { LabOption } from "@/lib/llm/models";
import type { BestOffer } from "@/lib/llm/route-table";
import { BestChip } from "@/components/best-toggle";

/** Developer Model Lab props. Null on creator builds: no picker, no tags. */
export type DoctorLab = { options: LabOption[]; current: string } | null;

function LabSelect({
  lab,
  value,
  onChange,
  name,
  label,
}: {
  lab: NonNullable<DoctorLab>;
  value: string;
  onChange: (value: string) => void;
  name?: string;
  label: string;
}) {
  return (
    <select name={name} value={value} onChange={(event) => onChange(event.target.value)} aria-label={label}>
      {name ? <option value="auto">Auto</option> : <option value="">{label}…</option>}
      {lab.options.map((option) => (
        <option key={option.id} value={option.id} disabled={!option.ready}>
          {option.label}
          {option.ready ? "" : " (no key)"}
        </option>
      ))}
    </select>
  );
}

/**
 * One Channel Doctor chat. `threadId` null = a new chat: the first answer creates it and `onSaved`
 * reports the saved messages (with their thread id) so the session list can update.
 * Remount with a new `key` to switch chats.
 */
export function ChannelDoctorThread({
  initialMessages,
  initialPrompt = "",
  threadId = null,
  lab = null,
  best = null,
  onSaved,
  context = null,
}: {
  /** Context chip options; null hides the chip. */
  context?: ContextChipOptions | null;
  initialMessages: DoctorMessageRecord[];
  initialPrompt?: string;
  threadId?: string | null;
  lab?: DoctorLab;
  /** Best · 5 toggle; null hides it. */
  best?: BestOffer | null;
  onSaved?: (messages: DoctorMessageRecord[]) => void;
}) {
  const [currentId, setCurrentId] = useState(threadId);
  const [draft, setDraft] = useState(initialPrompt);
  const [model, setModel] = useState(lab?.current ?? "auto");
  const [asked, setAsked] = useState("");
  const [bestOn, setBestOn] = useState(false);
  const [fileNames, setFileNames] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const channelContext = useChannelContext({ collections: context?.collections ?? [], channels: context?.channels ?? [], recent: context?.recent ?? [] });
  const clearFiles = () => {
    if (fileRef.current) fileRef.current.value = "";
    setFileNames([]);
  };
  const formRef = useRef<HTMLFormElement>(null);
  const logRef = useRef<HTMLOListElement>(null);
  const [state, formAction, pending] = useActionState<DoctorAskState, FormData>(
    async (prev, formData) => {
      const question = String(formData.get("question") ?? "");
      setAsked(question);
      const result = await askChannelDoctor(prev, formData);
      if (result?.error) setDraft(question);
      else {
        setDraft("");
        // Best and attachments belong to one question: they reset after it's answered.
        setBestOn(false);
        clearFiles();
      }
      const saved = result?.messages?.[0]?.threadId;
      if (saved && result.messages) {
        setCurrentId(saved);
        onSaved?.(result.messages);
      }
      setAsked("");
      return result;
    },
    null,
  );
  const messages = state?.messages ?? initialMessages;
  const offer = state?.best ?? best;

  /** Model Lab compare: same question, another model, appended to the thread. */
  function askAgain(question: string, with_: string) {
    if (!with_ || pending) return;
    const data = new FormData();
    data.set("question", question);
    data.set("memory", "on");
    data.set("model", with_);
    data.set("threadId", currentId ?? "");
    startTransition(() => formAction(data));
  }

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages.length, pending]);

  return (
    <div className="doctor-thread">
      {messages.length > 0 || pending ? (
        <ol className="doctor-log" ref={logRef} aria-live="polite">
          {messages.map((message, index) => (
            <li key={message.id} data-role={message.role} className="doctor-msg">
              {message.role === "user" ? null : (
                <span className="doctor-msg-avatar" aria-hidden="true">
                  <ChannelDoctor size={28} />
                </span>
              )}
              <div className="chat-bubble">
                <span className="sr-only">
                  {message.role === "user" ? "You: " : "Channel Doctor: "}
                </span>
                {message.role === "user" ? <p>{message.body}</p> : <ChatMarkdown text={message.body} />}
                {lab && message.role === "doctor" ? (
                  <div className="lab-tag">
                    <b>{message.model ?? "Auto"}</b>
                    {messages[index - 1]?.role === "user" ? (
                      <LabSelect
                        lab={lab}
                        value=""
                        label="Ask again with"
                        onChange={(value) => askAgain(messages[index - 1]!.body, value)}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
          {pending && asked ? (
            <>
              <li data-role="user" className="doctor-msg">
                <div className="chat-bubble"><p>{asked}</p></div>
              </li>
              <li data-role="doctor" className="doctor-msg is-thinking">
                <span className="doctor-msg-avatar" aria-hidden="true">
                  <ChannelDoctor size={28} />
                </span>
                <div className="chat-bubble"><p>{DOCTOR_THINKING}</p></div>
              </li>
            </>
          ) : null}
        </ol>
      ) : (
        <div className="doctor-suggest">
          {SUGGESTED_DOCTOR_QUESTIONS.map((question) => (
            <button key={question} type="button" onClick={() => setDraft(question)}>
              {question}
            </button>
          ))}
        </div>
      )}

      <form action={formAction} ref={formRef} className="doctor-compose">
        {/* Channel Doctor exists to read your channel, so memory is always on. */}
        <input name="memory" type="hidden" value="on" />
        <input name="threadId" type="hidden" value={currentId ?? ""} />
        <textarea
          name="question"
          rows={2}
          maxLength={DOCTOR_PROMPT_MAX}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && draft.trim()) {
              event.preventDefault();
              formRef.current?.requestSubmit();
            }
          }}
          placeholder="Ask Channel Doctor about your channel…"
          aria-label={CHANNEL_DOCTOR_CTA}
        />
        {fileNames.length > 0 || (context && !channelContext.isDefault) || (bestOn && offer?.state === "ready") ? (
          <div className="composer-chips" aria-label="Attached to this question">
            {fileNames.length > 0 ? (
              <Chip label={fileNames.length === 1 ? fileNames[0]! : `${fileNames.length} files`} onRemove={clearFiles} />
            ) : null}
            {context ? <ChannelContextChip context={channelContext} /> : null}
            <BestChip offer={offer} on={bestOn} onChange={setBestOn} />
          </div>
        ) : null}
        <input
          ref={fileRef}
          name="attachments"
          type="file"
          multiple
          hidden
          accept={DOCTOR_ATTACH_ACCEPT}
          onChange={(e) => setFileNames(Array.from(e.target.files ?? []).slice(0, DOCTOR_ATTACH_MAX_FILES).map((f) => f.name))}
        />
        {context ? <ChannelContextFields context={channelContext} /> : null}
        <div className="doctor-compose-bar">
          <PlusMenu
            id="doctor-menu"
            items={(close) => (
              <MenuItem
                icon="file"
                label="Upload files"
                meta={`PDF, text · up to ${DOCTOR_ATTACH_MAX_FILES}`}
                onClick={() => {
                  fileRef.current?.click();
                  close();
                }}
              />
            )}
            context={context ? channelContext : null}
            best={offer}
            bestOn={bestOn}
            onBest={setBestOn}
          />
          {lab ? (
            <span className="pill lab-pick" title="Model Lab: which model answers this question">
              <LabSelect lab={lab} name="model" value={model} onChange={setModel} label="Model" />
            </span>
          ) : null}
          <button type="submit" className="btn-primary" disabled={pending || !draft.trim()}>
            {pending ? DOCTOR_THINKING : "Ask →"}
          </button>
        </div>
        {state?.error ? (
          <p role="status" className="text-sm text-[var(--accent-red)]">
            {state.error}
          </p>
        ) : null}
      </form>
    </div>
  );
}
