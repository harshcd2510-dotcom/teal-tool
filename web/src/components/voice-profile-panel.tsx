"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  acceptVoiceSuggestion,
  editVoiceProfileField,
  hideVoiceExcerptAction,
  previewVoice,
  rebuildVoiceProfileAction,
  unlockVoiceProfileField,
} from "@/app/identity/voice-actions";

/** One editable line of the profile. `edited`: the creator set it, so rebuilds keep it. */
export type VoiceTraitView = { key: string; label: string; value: string; edited: boolean };
export type VoiceListView = { key: "signaturePhrases" | "avoid"; label: string; values: string[]; edited: boolean };

export type VoiceProfileView = {
  status: "none" | "building" | "ready" | "failed";
  /** Samples changed since the last build. */
  stale: boolean;
  note: string | null;
  sourceCount: number;
  voiceOn: boolean;
  profile: {
    /** Only the counted basics so far: the full description didn't come through. */
    basicsOnly: boolean;
    thin: boolean;
    summary: VoiceTraitView;
    traits: VoiceTraitView[];
    phrases: VoiceListView;
    avoid: VoiceListView;
    excerpts: Array<{ id: string; kind: string; text: string }>;
    meta: string[];
  } | null;
  suggestions: Array<{ key: string; label: string; value: string }>;
};

type Profile = NonNullable<VoiceProfileView["profile"]>;

export function VoiceProfilePanel({ view }: { view: VoiceProfileView }) {
  const router = useRouter();
  const building = view.status === "building";

  // While a build runs, check back every few seconds so the profile appears without a reload.
  useEffect(() => {
    if (!building) return;
    const timer = window.setInterval(() => router.refresh(), 6000);
    return () => window.clearInterval(timer);
  }, [building, router]);

  return (
    <section className="vp-panel" aria-labelledby="voice-profile-title">
      <header className="vp-head">
        <div>
          <h2 id="voice-profile-title">Your writing voice</h2>
          <p>Teal writes your scripts, hooks and Ask Teal edits the way you talk.</p>
        </div>
        <StatusPill view={view} />
      </header>

      {!view.voiceOn ? (
        <p className="vp-notice">Voice is off, so scripts don’t use this right now. Turn Voice on at the top of Identity.</p>
      ) : null}

      {view.profile ? (
        <ProfileBody view={view} profile={view.profile} />
      ) : view.sourceCount === 0 ? (
        <div className="vp-empty">
          <p className="vp-empty-title">Teach Teal how you talk</p>
          <p>
            Add two or three samples below: captions from your own videos, or scripts you wrote. Teal picks up your
            language mix, your rhythm and the phrases you really use, then writes every script that way.
          </p>
        </div>
      ) : view.status === "failed" ? (
        <div className="vp-empty">
          <p className="vp-empty-title">Teal couldn’t read your samples</p>
          <p>{view.note ?? "Something went wrong on our side."}</p>
          <RebuildButton label="Try again" />
        </div>
      ) : (
        <div className="vp-empty" aria-live="polite">
          <p className="vp-empty-title">
            Reading your {view.sourceCount === 1 ? "sample" : `${view.sourceCount} samples`}…
          </p>
          <p>About a minute. You can leave this page; scripts pick up your voice as soon as it’s ready.</p>
          <div className="vp-progress" aria-hidden="true" />
        </div>
      )}
    </section>
  );
}

function StatusPill({ view }: { view: VoiceProfileView }) {
  if (view.status === "building") return <span className="vp-status is-busy">Building…</span>;
  if (!view.profile) return view.status === "failed" ? <span className="vp-status is-off">Not built</span> : null;
  if (view.stale) return <span className="vp-status is-warn">Out of date</span>;
  if (view.profile.basicsOnly) return <span className="vp-status is-warn">Basics only</span>;
  return <span className="vp-status is-ready">Ready</span>;
}

/** At most one notice at a time, the most useful one, with its fix next to it. */
function notice(view: VoiceProfileView, profile: Profile): { text: string; rebuild: boolean } | null {
  if (view.status === "building") return { text: "Updating with your latest samples…", rebuild: false };
  if (view.stale) return { text: "You changed your samples since this was built.", rebuild: true };
  if (profile.basicsOnly) {
    return { text: "So far Teal has only counted the basics: language, pace and sentence length.", rebuild: true };
  }
  if (view.note) return { text: view.note, rebuild: true };
  if (profile.thin) return { text: "Built from a small sample. Add another video’s captions for a closer match.", rebuild: false };
  return null;
}

function ProfileBody({ view, profile }: { view: VoiceProfileView; profile: Profile }) {
  const banner = notice(view, profile);
  const edited = [...profile.traits, profile.avoid].filter((item) => item.edited).length;
  return (
    <div className="vp-body">
      {banner ? (
        <div className="vp-notice" role="status">
          <p>{banner.text}</p>
          {banner.rebuild ? <RebuildButton /> : null}
        </div>
      ) : null}

      <EditableTrait key={`summary:${profile.summary.value}`} trait={profile.summary} variant="summary" />
      <p className="vp-meta">
        <span>{profile.meta.join(" · ")}</span>
        {!banner?.rebuild && view.status !== "building" ? <RebuildButton quiet /> : null}
      </p>

      <ListField
        key={`phrases:${profile.phrases.values.join("|")}`}
        list={profile.phrases}
        hint="Teal uses one or two where they fit, never all of them."
        placeholder={profile.phrases.values.length ? "Add a phrase" : "A phrase you often say, then Enter"}
      />

      <TryVoice />

      <div className="vp-folds">
        <Fold title="Fine-tune" detail={`${profile.traits.length + 1} details${edited ? ` · ${edited} edited by you` : ""}`}>
          <dl className="vp-traits">
            {profile.traits.map((trait) => (
              <EditableTrait key={`${trait.key}:${trait.value}`} trait={trait} variant="row" />
            ))}
          </dl>
          <ListField
            key={`avoid:${profile.avoid.values.join("|")}`}
            list={profile.avoid}
            hint="Words and habits that don’t sound like you."
            placeholder={profile.avoid.values.length ? "Add one" : "e.g. formal words like “moreover”"}
          />
        </Fold>

        {profile.excerpts.length > 0 ? (
          <Fold
            title="Your words Teal learns from"
            detail={`${profile.excerpts.length} ${profile.excerpts.length === 1 ? "passage" : "passages"}`}
          >
            <p className="vp-hint">
              Teal shows these to the writer as examples of how you sound, never to copy. Remove any that aren’t typical of
              you.
            </p>
            <ul className="vp-excerpts">
              {profile.excerpts.map((row) => (
                <Excerpt key={row.id} row={row} />
              ))}
            </ul>
          </Fold>
        ) : null}

        {view.suggestions.length > 0 ? (
          <Fold title="Fill your Script and Voice picks" detail={`${view.suggestions.length} from your samples`}>
            <p className="vp-hint">Nothing changes on your cards until you tap Use.</p>
            <ul className="vp-suggestions">
              {view.suggestions.map((row) => (
                <Suggestion key={row.key} row={row} />
              ))}
            </ul>
          </Fold>
        ) : null}
      </div>
    </div>
  );
}

function Fold({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return (
    <details className="vp-fold">
      <summary>
        {title} <span>{detail}</span>
      </summary>
      <div className="vp-fold-body">{children}</div>
    </details>
  );
}

function RebuildButton({ label = "Rebuild", quiet }: { label?: string; quiet?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <span className="vp-rebuild">
      <button
        type="button"
        className={quiet ? "vp-link" : "vp-btn is-quiet"}
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await rebuildVoiceProfileAction();
            setMessage(result.error ?? result.message ?? null);
            router.refresh();
          })
        }
      >
        {pending ? "Starting…" : label}
      </button>
      {message ? <small role="status">{message}</small> : null}
    </span>
  );
}

function UnlockButton({ trait }: { trait: { key: string; label: string } }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className="vp-link"
      disabled={pending}
      title="Teal rewrites this from your samples on the next build."
      aria-label={`Let Teal update ${trait.label}`}
      onClick={() =>
        startTransition(async () => {
          await unlockVoiceProfileField(trait.key);
          router.refresh();
        })
      }
    >
      {pending ? "Handing back…" : "Let Teal update"}
    </button>
  );
}

function EditedMark({ trait }: { trait: { key: string; label: string; edited: boolean } }) {
  if (!trait.edited) return null;
  return (
    <>
      <span className="vp-edited">Edited by you</span>
      <UnlockButton trait={trait} />
    </>
  );
}

/** Reads as text; Edit turns it into a box. Saving locks it so rebuilds keep the creator's words. */
function EditableTrait({ trait, variant }: { trait: VoiceTraitView; variant: "summary" | "row" }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useState(trait.value);
  const [draft, setDraft] = useState(trait.value);
  const [error, setError] = useState<string | null>(null);
  const id = `voice-${trait.key}`;

  function save() {
    if (draft.trim() === shown.trim()) {
      setEditing(false);
      return;
    }
    startTransition(async () => {
      const result = await editVoiceProfileField({ key: trait.key, value: draft });
      if (result.error) {
        setError(result.error);
        return;
      }
      setError(null);
      setShown(draft.trim());
      setEditing(false);
      router.refresh();
    });
  }

  const editor = (
    <form
      className="vp-editor"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <textarea
        id={id}
        className="vp-textarea"
        rows={variant === "summary" ? 4 : 3}
        value={draft}
        maxLength={600}
        autoFocus
        aria-label={trait.label}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setDraft(shown);
            setEditing(false);
          } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            save();
          }
        }}
      />
      <div className="vp-editor-actions">
        <button type="submit" className="vp-btn" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          className="vp-link"
          onClick={() => {
            setDraft(shown);
            setEditing(false);
          }}
        >
          Cancel
        </button>
        {error ? <small className="vp-error">{error}</small> : null}
      </div>
    </form>
  );

  const actions = (
    <div className="vp-actions">
      <button
        type="button"
        className="vp-link"
        onClick={() => setEditing(true)}
        aria-label={`${shown ? "Edit" : "Add"} ${trait.label}`}
      >
        {shown ? "Edit" : "Add"}
      </button>
      <EditedMark trait={trait} />
    </div>
  );

  if (variant === "summary") {
    return (
      <div className="vp-summary">
        <p className="vp-label" id={`${id}-label`}>
          {trait.label}
        </p>
        {editing ? (
          editor
        ) : (
          <>
            <p className={`vp-summary-text${shown ? "" : " is-empty"}`}>
              {shown || "Teal couldn’t put your voice into words yet."}
            </p>
            {actions}
          </>
        )}
      </div>
    );
  }
  return (
    <div className="vp-trait">
      <dt>{trait.label}</dt>
      <dd>
        {editing ? (
          editor
        ) : (
          <>
            <p className={shown ? undefined : "is-empty"}>{shown || "Not clear from your samples yet."}</p>
            {actions}
          </>
        )}
      </dd>
    </div>
  );
}

function ListField({ list, hint, placeholder }: { list: VoiceListView; hint: string; placeholder: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState(list.values);
  const [draft, setDraft] = useState("");
  const id = `voice-${list.key}`;

  function save(next: string[]) {
    setValues(next);
    startTransition(async () => {
      await editVoiceProfileField({ key: list.key, value: next.join("\n") });
      router.refresh();
    });
  }
  function add() {
    const clean = draft.trim();
    setDraft("");
    if (!clean || values.some((item) => item.toLowerCase() === clean.toLowerCase())) return;
    save([...values, clean]);
  }

  return (
    <div className={`vp-list${pending ? " is-saving" : ""}`}>
      <div className="vp-list-head">
        <label htmlFor={id}>{list.label}</label>
        <EditedMark trait={list} />
      </div>
      <p className="vp-hint">{hint}</p>
      <div className="id-tags">
        {values.map((item) => (
          <span key={item} className="id-tag">
            {item}
            <button type="button" aria-label={`Remove ${item}`} onClick={() => save(values.filter((value) => value !== item))}>
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          maxLength={120}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          onBlur={add}
          placeholder={placeholder}
        />
      </div>
    </div>
  );
}

function Excerpt({ row }: { row: { id: string; kind: string; text: string } }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <li className={pending ? "is-saving" : undefined}>
      <span className="vp-kind">{row.kind}</span>
      <blockquote>{row.text}</blockquote>
      <button
        type="button"
        className="vp-link"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            await hideVoiceExcerptAction(row.id);
            setHidden(true);
            router.refresh();
          })
        }
      >
        Not typical
      </button>
    </li>
  );
}

function Suggestion({ row }: { row: { key: string; label: string; value: string } }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <li>
      <span>
        {row.label} <strong>{row.value}</strong>
      </span>
      <button
        type="button"
        className="vp-btn is-quiet"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await acceptVoiceSuggestion(row.key);
            if (result.error) setError(result.error);
            else router.refresh();
          })
        }
      >
        {pending ? "Adding…" : "Use"}
      </button>
      {error ? <small className="vp-error">{error}</small> : null}
    </li>
  );
}

/** The convincing moment: the same opening, plain and in the creator's voice, side by side. */
function TryVoice() {
  const [pending, startTransition] = useTransition();
  const [topic, setTopic] = useState("");
  const [result, setResult] = useState<{ topic: string; plain: string | null; voiced: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function run(event: { preventDefault(): void }) {
    event.preventDefault();
    const asked = topic.trim();
    startTransition(async () => {
      const next = await previewVoice(asked);
      if ("error" in next) {
        setError(next.error);
        return;
      }
      setError(null);
      setResult({ topic: asked, ...next });
    });
  }

  return (
    <div className="vp-try">
      <div>
        <h3>Try it</h3>
        <p>Give Teal a topic. It writes the opening twice, plain and in your voice, so you can hear the difference.</p>
      </div>
      <form onSubmit={run} className="vp-try-form">
        <input
          className="vp-input"
          value={topic}
          onChange={(event) => setTopic(event.target.value)}
          placeholder="A video topic, e.g. why most budgets fail"
          maxLength={160}
          aria-label="Video topic"
        />
        <button type="submit" className="vp-btn" disabled={pending || topic.trim().length < 3}>
          {pending ? "Writing…" : "Write both"}
        </button>
      </form>
      <small className="vp-cost">Uses a little of your plan.</small>
      {error ? (
        <p className="vp-error" role="alert">
          {error}
        </p>
      ) : null}
      {pending ? (
        <div className="vp-compare is-loading" aria-hidden="true">
          <div className="is-plain">
            <span />
            <span />
            <span />
          </div>
          <div className="is-voiced">
            <span />
            <span />
            <span />
          </div>
        </div>
      ) : result ? (
        <div className="vp-compare" aria-live="polite" aria-label={`Two openings for “${result.topic}”`}>
          <figure className="is-plain">
            <figcaption>Plain</figcaption>
            <p>{result.plain ?? "Teal couldn’t write the plain one this time."}</p>
          </figure>
          <figure className="is-voiced">
            <figcaption>In your voice</figcaption>
            <p>{result.voiced}</p>
          </figure>
        </div>
      ) : null}
    </div>
  );
}
