"use client";

import { useActionState, useState } from "react";
import {
  removeIdentityTranscript,
  uploadIdentityTranscript,
} from "@/app/identity/actions";
import { addIdentityVoiceScript } from "@/app/identity/voice-actions";
import { MAX_IDENTITY_VOICE_TRANSCRIPTS } from "@/lib/voice/types";

export type VoiceTranscriptView = {
  id: string;
  filename: string;
  format: string;
  cueCount: number;
  durationMs: number;
  createdAtLabel: string;
};

function durationLabel(ms: number): string {
  const totalS = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalS / 60);
  const s = totalS % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** The creator's own words Teal learns the voice from: captions they exported, scripts they wrote. */
export function VoiceTranscriptPanel({
  transcripts,
}: {
  transcripts: VoiceTranscriptView[];
}) {
  const remaining = Math.max(0, MAX_IDENTITY_VOICE_TRANSCRIPTS - transcripts.length);
  const first = transcripts.length === 0;

  return (
    <section className="vp-samples" aria-labelledby="voice-samples-title">
      <div className="vp-section-head">
        <div>
          <h3 id="voice-samples-title">Samples</h3>
          <p>
            Captions from your own videos or scripts you wrote. Pick videos where you sound most like yourself.
          </p>
        </div>
        <span className="vp-count">
          {transcripts.length} of {MAX_IDENTITY_VOICE_TRANSCRIPTS}
        </span>
      </div>

      {transcripts.length > 0 ? (
        <ul className="vp-sample-list">
          {transcripts.map((row) => (
            <SampleRow key={row.id} row={row} />
          ))}
        </ul>
      ) : null}

      {remaining > 0 ? (
        <AddSample primary={first} />
      ) : (
        <p className="vp-hint">
          That’s {MAX_IDENTITY_VOICE_TRANSCRIPTS} samples, the most Teal keeps. Remove one to add another.
        </p>
      )}
    </section>
  );
}

function SampleRow({ row }: { row: VoiceTranscriptView }) {
  const [deleteState, deleteAction, deleting] = useActionState(
    async () => removeIdentityTranscript(row.id),
    null,
  );
  const kind =
    row.format === "text"
      ? "Script"
      : `Captions${row.durationMs > 0 ? ` · ${durationLabel(row.durationMs)}` : ""}`;
  return (
    <li className={deleting ? "is-saving" : undefined}>
      <div className="vp-sample-text">
        <p className="vp-sample-name">{row.filename}</p>
        <p className="vp-sample-meta">
          {kind} · added {row.createdAtLabel}
        </p>
        {deleteState?.error ? <p className="vp-error">{deleteState.error}</p> : null}
      </div>
      <form action={deleteAction}>
        <button disabled={deleting} className="vp-link is-danger" aria-label={`Remove ${row.filename}`}>
          {deleting ? "Removing…" : "Remove"}
        </button>
      </form>
    </li>
  );
}

function AddSample({ primary }: { primary: boolean }) {
  const [mode, setMode] = useState<"captions" | "script">("captions");
  return (
    <div className="vp-add">
      <div className="vp-seg" role="group" aria-label="Add a sample">
        <button type="button" aria-pressed={mode === "captions"} onClick={() => setMode("captions")}>
          Upload captions
        </button>
        <button type="button" aria-pressed={mode === "script"} onClick={() => setMode("script")}>
          Paste a script
        </button>
      </div>
      {mode === "captions" ? <CaptionsForm primary={primary} /> : <ScriptForm primary={primary} />}
    </div>
  );
}

function CaptionsForm({ primary }: { primary: boolean }) {
  const [state, action, uploading] = useActionState(
    async (_prev: { error?: string } | null, formData: FormData) => uploadIdentityTranscript(formData),
    null,
  );
  return (
    <form action={action} className="vp-add-form">
      <label className="vp-field-label" htmlFor="identity-voice-file">
        A .srt or .vtt file from YouTube Studio → Subtitles → your video → ⋮ → Download
      </label>
      <input
        id="identity-voice-file"
        type="file"
        name="file"
        accept=".srt,.vtt,text/vtt,application/x-subrip"
        disabled={uploading}
        className="vp-file"
      />
      <div className="vp-add-foot">
        <button disabled={uploading} className={primary ? "vp-btn" : "vp-btn is-quiet"}>
          {uploading ? "Reading…" : "Add captions"}
        </button>
        <small className="vp-hint">Teal never pulls captions from YouTube on its own.</small>
      </div>
      {state?.error ? <p className="vp-error">{state.error}</p> : null}
    </form>
  );
}

function ScriptForm({ primary }: { primary: boolean }) {
  const [state, action, saving] = useActionState(
    async (_prev: { error?: string; ok?: boolean } | null, formData: FormData) => addIdentityVoiceScript(formData),
    null,
  );
  return (
    <form action={action} className="vp-add-form">
      <label className="vp-field-label" htmlFor="identity-voice-script">
        A script you wrote, the way you say it
      </label>
      <textarea
        id="identity-voice-script"
        name="text"
        rows={6}
        disabled={saving}
        placeholder="Paste at least 80 words…"
        className="vp-textarea"
      />
      <input
        name="title"
        maxLength={80}
        disabled={saving}
        placeholder="Name (optional)"
        aria-label="Script name"
        className="vp-input"
      />
      <label className="vp-field-label is-quiet" htmlFor="identity-voice-script-file">
        Or choose a .txt or .md file
      </label>
      <input
        id="identity-voice-script-file"
        type="file"
        name="file"
        accept=".txt,.md,text/plain,text/markdown"
        disabled={saving}
        className="vp-file"
      />
      <div className="vp-add-foot">
        <button disabled={saving} className={primary ? "vp-btn" : "vp-btn is-quiet"}>
          {saving ? "Saving…" : "Add script"}
        </button>
      </div>
      {state?.error ? <p className="vp-error">{state.error}</p> : null}
    </form>
  );
}
