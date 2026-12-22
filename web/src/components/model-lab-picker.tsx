import { setLabModelAction } from "@/app/model-lab-actions";
import { MODEL_LAB_AUTO, type LabOption } from "@/lib/llm/models";

/**
 * Developer-only: one model for every Teal call (Produce, Tools, Doctor, Avatar).
 * Only rendered when the Model Lab is on. Creators never see it.
 */
export function ModelLabPicker({ options, current }: { options: LabOption[]; current: string }) {
  const rows = [{ id: MODEL_LAB_AUTO, label: "Auto", blurb: "Normal router", ready: true }, ...options];
  return (
    <div className="lab-grid" role="radiogroup" aria-label="Model for every Teal call">
      {rows.map((option) => (
        <form key={option.id} action={setLabModelAction}>
          <input type="hidden" name="model" value={option.id} />
          <button
            role="radio"
            aria-checked={current === option.id}
            disabled={!option.ready}
            className="lab-option"
            title={option.ready ? option.blurb : "Add the API key to web/.env.local"}
          >
            <span>{option.label}</span>
            <small>{option.ready ? option.blurb : "No API key"}</small>
          </button>
        </form>
      ))}
    </div>
  );
}
