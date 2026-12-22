"use client";

import { useState, useTransition } from "react";
import {
  lockIdentityFieldAction,
  saveIdentityFieldAction,
  saveIdentitySettingsAction,
} from "@/app/identity/actions";
import { Tip } from "@/components/help/tip";
import { IDENTITY_PART_HELP } from "@/lib/help/copy";
import { provenanceLabel, type IdentityCard, type IdentityFieldDef, type IdentityProvenance } from "@/lib/identity";

export type IdentityFieldView = {
  key: string;
  label: string;
  hint?: string;
  kind: IdentityFieldDef["kind"];
  value: string;
  provenance: IdentityProvenance | null;
  locked: boolean;
  options?: string[];
  suggestions?: string[];
  placeholder?: string;
  essential?: boolean;
};

function asText(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

function splitTags(value: string) {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function IdentityFieldList({
  card,
  fields,
}: {
  card: IdentityCard;
  fields: IdentityFieldView[];
}) {
  const essentials = fields.filter((field) => field.essential);
  const rest = fields.filter((field) => !field.essential);
  const restFilled = rest.filter((field) => field.value.trim()).length;
  return (
    <div className="id-fields">
      {(essentials.length ? essentials : fields).map((item) => (
        <IdentityFieldEditor key={`${card}-${item.key}`} card={card} field={item} />
      ))}
      {essentials.length && rest.length ? (
        <details className="id-more">
          <summary>
            Fine-tune <span>{restFilled ? `${restFilled} of ${rest.length} set` : `${rest.length} more`}</span>
          </summary>
          <div className="id-fields">
            {rest.map((item) => (
              <IdentityFieldEditor key={`${card}-${item.key}`} card={card} field={item} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function LockIcon({ locked }: { locked: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d={locked ? "M8 11V7a4 4 0 0 1 8 0v4" : "M8 11V7a4 4 0 0 1 7.5-2"} />
    </svg>
  );
}

function IdentityFieldEditor({ card, field }: { card: IdentityCard; field: IdentityFieldView }) {
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useState(field.value);
  const [saved, setSaved] = useState(field.value);
  const [draft, setDraft] = useState("");
  const [locked, setLocked] = useState(field.locked);
  const [provenance, setProvenance] = useState(field.provenance);
  const [error, setError] = useState<string | null>(null);
  const inputId = `identity-${card}-${field.key}`;

  function persist(nextValue: string) {
    if (asText(nextValue) === asText(saved)) return;
    setValue(nextValue);
    startTransition(async () => {
      const result = await saveIdentityFieldAction({ card, key: field.key, value: nextValue });
      if (result.error) {
        setError(result.error);
        return;
      }
      setError(null);
      setSaved(nextValue);
      setProvenance("creator_set");
    });
  }

  function toggleLock() {
    const next = !locked;
    setLocked(next);
    startTransition(async () => {
      const result = await lockIdentityFieldAction({ card, key: field.key, locked: next });
      if (result.error) {
        setLocked(!next);
        setError(result.error);
      }
    });
  }

  const tags = field.kind === "list" ? splitTags(value) : [];
  const addTag = (tag: string) => {
    const clean = tag.trim().replace(/,$/, "");
    if (!clean || tags.some((t) => t.toLowerCase() === clean.toLowerCase())) return;
    persist([...tags, clean].join(", "));
    setDraft("");
  };
  const optionMatch = field.options?.find((o) => o.toLowerCase() === value.trim().toLowerCase());
  const custom = field.options && value.trim() && !optionMatch ? value : null;

  return (
    <div className={`id-field${pending ? " is-saving" : ""}${locked ? " is-locked" : ""}`}>
      <div className="id-field-head">
        <label htmlFor={inputId}>{field.label}</label>
        {provenance && provenance !== "creator_set" ? (
          <span className="id-source">{provenanceLabel(provenance)}</span>
        ) : null}
        <button
          type="button"
          className="id-lock"
          onClick={toggleLock}
          aria-pressed={locked}
          aria-label={locked ? `Unlock ${field.label}` : `Lock ${field.label}`}
          title={locked ? "Locked — Teal won’t change this" : "Lock so Teal never changes this"}
        >
          <LockIcon locked={locked} />
        </button>
      </div>

      {field.options ? (
        <div className="id-choices" role="radiogroup" aria-label={field.label} id={inputId}>
          {field.options.map((option) => {
            const on = optionMatch === option;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={on}
                className="id-choice"
                onClick={() => persist(on ? "" : option)}
              >
                {option}
              </button>
            );
          })}
          {custom ? <span className="id-choice is-custom">{custom}</span> : null}
        </div>
      ) : field.kind === "list" ? (
        <div className="id-tags">
          {tags.map((tag) => (
            <span key={tag} className="id-tag">
              {tag}
              <button type="button" aria-label={`Remove ${tag}`} onClick={() => persist(tags.filter((t) => t !== tag).join(", "))}>
                ×
              </button>
            </span>
          ))}
          <input
            id={inputId}
            value={draft}
            onChange={(event) => {
              const next = event.target.value;
              if (next.endsWith(",")) addTag(next);
              else setDraft(next);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addTag(draft);
              } else if (event.key === "Backspace" && !draft && tags.length) {
                persist(tags.slice(0, -1).join(", "));
              }
            }}
            onBlur={() => addTag(draft)}
            placeholder={tags.length ? "Add…" : field.placeholder ?? "Type and press Enter"}
          />
          {field.suggestions
            ?.filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase()))
            .slice(0, 5)
            .map((s) => (
              <button key={s} type="button" className="id-suggest" onClick={() => addTag(s)}>
                + {s}
              </button>
            ))}
        </div>
      ) : (
        <input
          id={inputId}
          className="id-input"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onBlur={() => persist(value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") (event.target as HTMLInputElement).blur();
          }}
          placeholder={field.placeholder ?? "Add this"}
        />
      )}
      {error ? <small className="text-[var(--accent-red)]">{error}</small> : null}
    </div>
  );
}

const TOGGLES: Array<{ section: "global" | "creator" | "channel" | "thumb" | "script" | "voice"; label: string }> = [
  { section: "global", label: "Identity" },
  { section: "creator", label: "Creator" },
  { section: "channel", label: "Channel" },
  { section: "thumb", label: "Thumbnail" },
  { section: "script", label: "Script" },
  { section: "voice", label: "Voice" },
];

export function IdentityToggles({
  globalOn,
  creatorOn,
  channelOn,
  thumbOn,
  scriptOn,
  voiceOn,
}: {
  globalOn: boolean;
  creatorOn: boolean;
  channelOn: boolean;
  thumbOn: boolean;
  scriptOn: boolean;
  voiceOn: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState({
    global: globalOn,
    creator: creatorOn,
    channel: channelOn,
    thumb: thumbOn,
    script: scriptOn,
    voice: voiceOn,
  });
  const [error, setError] = useState<string | null>(null);

  function toggle(section: (typeof TOGGLES)[number]["section"]) {
    const next = !state[section];
    setState((current) => ({ ...current, [section]: next }));
    startTransition(async () => {
      const result = await saveIdentitySettingsAction({ [section]: next });
      if (result.error) {
        setState((current) => ({ ...current, [section]: !next }));
        setError(result.error);
        return;
      }
      setError(null);
    });
  }

  const parts = TOGGLES.filter((item) => item.section !== "global");
  return (
    <div className={`id-toggles${pending ? " is-pending" : ""}`}>
      <button
        type="button"
        role="switch"
        aria-checked={state.global}
        className="id-master"
        onClick={() => toggle("global")}
      >
        <span className="switch" aria-hidden="true" />
        <span className="id-master-text">
          <b>Identity {state.global ? "on" : "off"}</b>
          <small>{state.global ? "Used in every new Video" : "New Videos ignore it"}</small>
        </span>
      </button>
      <div className="id-parts" aria-label="Use in new Videos" data-off={!state.global || undefined}>
        <span className="id-parts-label">Use for</span>
        {parts.map((item) => (
          <Tip key={item.section} side="bottom" text={IDENTITY_PART_HELP[item.section as keyof typeof IDENTITY_PART_HELP]}>
            <button
              type="button"
              role="switch"
              aria-checked={state[item.section]}
              className="id-part"
              onClick={() => {
                if (state.global) toggle(item.section);
              }}
            >
              {item.label}
              <span className="mini-switch" aria-hidden="true" />
            </button>
          </Tip>
        ))}
      </div>
      {error ? <p className="text-xs text-[var(--accent-red)]">{error}</p> : null}
    </div>
  );
}
