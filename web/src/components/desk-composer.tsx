"use client";

import type { BestOffer } from "@/lib/llm/route-table";
import { BestChip, BestMenuItem } from "@/components/best-toggle";
import Link from "next/link";
import {
  useOptimistic,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import { useFormStatus } from "react-dom";
import { makeCut, signInWithGoogle } from "@/app/actions";
import { saveIdentitySettingsAction } from "@/app/identity/actions";
import { BrandLockup } from "@/components/brand-mark";
import { Chip, Icon, MenuItem, MenuToggle, PlusIcon, useMenuDismiss } from "@/components/composer-parts";
import { HowItWorks } from "@/components/help/first-run";
import { Tip } from "@/components/help/tip";
import { COMPOSER_HELP, MENU_HINTS } from "@/lib/help/copy";
import {
  ChannelContextChip,
  ChannelContextFields,
  ChannelContextMenuRow,
  ChannelContextPanel,
  useChannelContext,
} from "@/components/context-chip";
import type { ContextRecentPick } from "@/lib/reference-library/context-chip";
import { normalizeDeskInput } from "@/lib/videos/desk-input";
import { LENGTH_PRESETS } from "@/lib/videos/production-package";

type ComposerLibraryItem = {
  id: string;
  kind: string;
  title: string;
  collectionIds: string[];
};
type ComposerLibraryCollection = { id: string; name: string; role?: string | null };
type LikeAspect = "thumbnail" | "title" | "format";
const LIKE_ASPECTS: Array<[LikeAspect, string]> = [
  ["thumbnail", "Thumbnails"],
  ["title", "Titles"],
  ["format", "Format"],
];
const likeLabel = (aspects: LikeAspect[] | undefined) =>
  aspects?.length
    ? ` · like its ${LIKE_ASPECTS.filter(([a]) => aspects.includes(a)).map(([, label]) => label).join(", ")}`
    : "";

function ProduceButton({ filled }: { filled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className="btn-primary" disabled={pending || !filled}>
      {pending ? "Opening your workspace…" : "Produce"}
      <span aria-hidden="true">→</span>
    </button>
  );
}
const subscribeDraft = () => () => {};
function readDraft() {
  try {
    return sessionStorage.getItem("teal-composer-draft") ?? "";
  } catch {
    return "";
  }
}
type ComposerDraft = {
  topic: string;
  sourceUrl: string;
  notes: string;
  memory: boolean;
  lengthKey: string;
};
function decodeDraft(value: string): ComposerDraft {
  const empty = {
    topic: "",
    sourceUrl: "",
    notes: "",
    memory: true,
    lengthKey: "auto",
  };
  try {
    const data = JSON.parse(value);
    if (data && typeof data === "object")
      return {
        topic: typeof data.topic === "string" ? data.topic : "",
        sourceUrl: typeof data.sourceUrl === "string" ? data.sourceUrl : "",
        notes: typeof data.notes === "string" ? data.notes : "",
        memory: data.memory !== false,
        lengthKey: LENGTH_PRESETS.some((p) => p.key === data.lengthKey)
          ? data.lengthKey
          : "auto",
      };
  } catch {
    return { ...empty, topic: value };
  }
  return empty;
}
export function DeskComposer({
  signedIn,
  identityOn = true,
  libraryCollections = [],
  libraryItems = [],
  initialLibrary = null,
  best = null,
  contextRecent = [],
  howItWorks = null,
}: {
  /** First-run "How it works" under the composer; null hides it. */
  howItWorks?: { dismissible: boolean } | null;
  /** The account's recent context chip picks. */
  contextRecent?: ContextRecentPick[];
  signedIn: boolean;
  identityOn?: boolean;
  libraryCollections?: ComposerLibraryCollection[];
  libraryItems?: ComposerLibraryItem[];
  initialLibrary?: { itemId: string; aspects: LikeAspect[] } | null;
  /** Best · 15 for the whole Produce; null hides it. */
  best?: BestOffer | null;
}) {
  const [bestOn, setBestOn] = useState(false);
  const savedDraft = useSyncExternalStore(subscribeDraft, readDraft, () => "");
  const [draftOverride, setDraft] = useState<ComposerDraft | null>(null);
  const [identityPending, startIdentityTransition] = useTransition();
  const [guestIdentity, setGuestIdentity] = useState(identityOn);
  const [identity, setIdentity] = useOptimistic(
    signedIn ? identityOn : guestIdentity,
  );
  const [identityError, setIdentityError] = useState<string | null>(null);
  const draft = draftOverride ?? decodeDraft(savedDraft);
  const { topic, sourceUrl, notes, memory, lengthKey } = draft;
  const canProduce = Boolean(normalizeDeskInput({ topic, notes, sourceUrl }));
  const [libraryPick, setLibraryPick] = useState<string[]>(
    initialLibrary ? [initialLibrary.itemId] : [],
  );
  const [aspects, setAspects] = useState<Record<string, LikeAspect[]>>(
    initialLibrary ? { [initialLibrary.itemId]: initialLibrary.aspects } : {},
  );
  const [libraryCollectionPick, setLibraryCollectionPick] = useState<string[]>(
    [],
  );
  const [linkOpen, setLinkOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const showLink = linkOpen || Boolean(sourceUrl.trim());
  const showNotes = notesOpen || Boolean(notes.trim());
  const [fileNames, setFileNames] = useState<string[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuView, setMenuView] = useState<"main" | "library" | "channels">("main");
  const channelContext = useChannelContext({
    collections: libraryCollections.map((c) => ({ id: c.id, name: c.name, role: c.role ?? null })),
    channels: libraryItems
      .filter((i) => i.kind === "channel")
      .map((i) => ({ id: i.id, title: i.title, collectionIds: i.collectionIds })),
    recent: contextRecent,
    // Produce keeps its references on the Video, so no "just this message" channels here.
    allowMessageOnly: false,
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useMenuDismiss(menuRef, menuOpen, () => setMenuOpen(false));
  const updateDraft = (patch: Partial<ComposerDraft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    try {
      sessionStorage.setItem("teal-composer-draft", JSON.stringify(next));
    } catch {
      /* optional browser storage */
    }
  };
  const changeTopic = (topic: string) => updateDraft({ topic });
  const toggleIdentity = () => {
    const next = !identity;
    startIdentityTransition(async () => {
      setIdentity(next);
      setIdentityError(null);
      if (!signedIn) {
        setGuestIdentity(next);
        return;
      }
      try {
        const result = await saveIdentitySettingsAction({ global: next });
        if (result.error) setIdentityError(result.error);
      } catch {
        setIdentityError("Identity could not be saved. Try again.");
      }
    });
  };
  const toggleLibraryItem = (id: string) => {
    const adding = !libraryPick.includes(id);
    setLibraryPick((current) =>
      current.includes(id)
        ? current.filter((row) => row !== id)
        : [...current, id].slice(0, 8),
    );
    setAspects((current) => {
      const next = { ...current };
      if (!adding) {
        delete next[id];
        return next;
      }
      const kind = libraryItems.find((item) => item.id === id)?.kind;
      next[id] = kind === "video" ? ["thumbnail"] : ["title"];
      return next;
    });
  };
  const toggleAspect = (id: string, aspect: LikeAspect) =>
    setAspects((current) => {
      const list = current[id] ?? [];
      return {
        ...current,
        [id]: list.includes(aspect) ? list.filter((a) => a !== aspect) : [...list, aspect],
      };
    });
  const toggleLibraryCollection = (id: string) => {
    setLibraryCollectionPick((current) =>
      current.includes(id)
        ? current.filter((row) => row !== id)
        : [...current, id].slice(0, 8),
    );
  };
  const pickedCollections = libraryCollections.filter((c) =>
    libraryCollectionPick.includes(c.id),
  );
  const pickedItems = libraryItems.filter((i) => libraryPick.includes(i.id));
  const fields = (
    <>
      <label htmlFor="desk-topic" className="sr-only">
        What are we making?
      </label>
      <textarea
        id="desk-topic"
        name="topic"
        className="idea-input"
        value={topic}
        onChange={(e) => changeTopic(e.target.value)}
        placeholder="An idea, a question, a story worth telling…"
        rows={3}
        required={!sourceUrl.trim() && !notes.trim()}
      />
      {(showLink || showNotes) && (
        <div className="composer-inline">
          {showLink && (
            <div className="inline-row">
              <input
                id="desk-url"
                name="sourceUrl"
                aria-label="Link"
                value={sourceUrl}
                onChange={(e) => updateDraft({ sourceUrl: e.target.value })}
                type="text"
                placeholder="Paste a link or YouTube URL"
                autoFocus={!sourceUrl}
              />
              <button
                type="button"
                className="inline-x"
                aria-label="Remove link"
                onClick={() => {
                  updateDraft({ sourceUrl: "" });
                  setLinkOpen(false);
                }}
              >
                ×
              </button>
            </div>
          )}
          {showNotes && (
            <div className="inline-row">
              <textarea
                id="desk-notes"
                name="notes"
                aria-label="Notes"
                value={notes}
                onChange={(e) => updateDraft({ notes: e.target.value })}
                rows={3}
                placeholder="Facts, sources, or your own transcript"
                autoFocus={!notes}
              />
              <button
                type="button"
                className="inline-x"
                aria-label="Remove notes"
                onClick={() => {
                  updateDraft({ notes: "" });
                  setNotesOpen(false);
                }}
              >
                ×
              </button>
            </div>
          )}
        </div>
      )}
      {(fileNames.length > 0 ||
        pickedCollections.length > 0 ||
        pickedItems.length > 0) && (
        <div className="composer-chips" aria-label="Attached context">
          {fileNames.length > 0 && (
            <Chip
              label={
                fileNames.length === 1
                  ? fileNames[0]
                  : `${fileNames.length} files`
              }
              onRemove={() => {
                if (fileRef.current) fileRef.current.value = "";
                setFileNames([]);
              }}
            />
          )}
          {pickedCollections.map((c) => (
            <Chip
              key={c.id}
              label={c.name}
              onRemove={() => toggleLibraryCollection(c.id)}
            />
          ))}
          {pickedItems.map((i) => (
            <Chip
              key={i.id}
              label={`${i.title}${likeLabel(aspects[i.id])}`}
              onRemove={() => toggleLibraryItem(i.id)}
            />
          ))}
        </div>
      )}
      {pickedItems.flatMap((i) =>
        (aspects[i.id] ?? []).map((aspect) => (
          <input
            key={`${i.id}:${aspect}`}
            type="hidden"
            name="libraryAspect"
            value={`${i.id}:${aspect}`}
          />
        )),
      )}
      <input
        ref={fileRef}
        id="desk-files"
        name="contextFiles"
        type="file"
        multiple
        hidden
        accept=".txt,.md,.csv,.json,.vtt,.srt,.pdf,image/*"
        onChange={(e) =>
          setFileNames(Array.from(e.target.files ?? []).map((f) => f.name))
        }
      />
      <input name="channelMemory" type="hidden" value={memory ? "on" : "off"} />
      <input name="identityOn" type="hidden" value={identity ? "on" : "off"} />
      <div className="composer-bar">
        <div className="composer-menu-wrap" ref={menuRef}>
          <Tip text={COMPOSER_HELP.plus}>
            <button
              type="button"
              className="icon-btn"
              aria-label="Add context"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls="composer-menu"
              onClick={() => {
                setMenuOpen(!menuOpen);
                setMenuView("main");
              }}
            >
              <PlusIcon />
            </button>
          </Tip>
          <div
            id="composer-menu"
            className="composer-menu"
            role="menu"
            hidden={!menuOpen}
          >
            <div hidden={menuView !== "main"}>
              <MenuItem
                icon="file"
                label="Upload files"
                meta="PDF, text, image"
                onClick={() => {
                  fileRef.current?.click();
                  setMenuOpen(false);
                }}
              />
              <MenuItem
                icon="link"
                label="Add a link"
                onClick={() => {
                  setLinkOpen(true);
                  setMenuOpen(false);
                }}
              />
              <MenuItem
                icon="note"
                label="Add notes"
                onClick={() => {
                  setNotesOpen(true);
                  setMenuOpen(false);
                }}
              />
              <MenuItem
                icon="library"
                label="From Library"
                meta={
                  libraryCollections.length
                    ? `${libraryCollections.length} ›`
                    : "Empty"
                }
                onClick={() => setMenuView("library")}
              />
              {signedIn ? <ChannelContextMenuRow context={channelContext} onOpen={() => setMenuView("channels")} /> : null}
              <hr />
              <MenuToggle
                icon="memory"
                label="Memory"
                hint={MENU_HINTS.memory}
                checked={memory}
                onClick={() => updateDraft({ memory: !memory })}
              />
              <MenuToggle
                icon="identity"
                label="Identity"
                hint={MENU_HINTS.identity}
                checked={identity}
                disabled={identityPending}
                onClick={toggleIdentity}
              />
              {signedIn ? <BestMenuItem offer={best} on={bestOn} onChange={setBestOn} /> : null}
            </div>
            {signedIn && menuView === "channels" ? (
              <ChannelContextPanel
                context={channelContext}
                onBack={() => setMenuView("main")}
                onDone={() => setMenuOpen(false)}
              />
            ) : null}
            <div hidden={menuView !== "library"}>
              <button
                type="button"
                className="menu-head"
                onClick={() => setMenuView("main")}
              >
                ‹ Library
              </button>
              {libraryCollections.length === 0 ? (
                <Link href="/library" className="menu-item">
                  <Icon name="library" /> Start a collection
                </Link>
              ) : (
                <div className="max-h-64 overflow-auto">
                  {libraryCollections.map((collection) => (
                    <div key={collection.id}>
                      <label className="menu-check">
                        <input
                          type="checkbox"
                          name="libraryCollectionId"
                          value={collection.id}
                          checked={libraryCollectionPick.includes(
                            collection.id,
                          )}
                          onChange={() =>
                            toggleLibraryCollection(collection.id)
                          }
                        />
                        {collection.name}
                      </label>
                      {libraryItems
                        .filter(
                          (item) =>
                            item.collectionIds.includes(collection.id) &&
                            (item.kind === "channel" || item.kind === "video"),
                        )
                        .map((item) => (
                          <div key={item.id}>
                            <label className="menu-check is-sub">
                              <input
                                type="checkbox"
                                name="libraryItemId"
                                value={item.id}
                                checked={libraryPick.includes(item.id)}
                                onChange={() => toggleLibraryItem(item.id)}
                              />
                              {item.title}
                            </label>
                            {libraryPick.includes(item.id) ? (
                              <div
                                className="menu-sub-row"
                                role="group"
                                aria-label={`Use ${item.title} for`}
                              >
                                <span>like its</span>
                                {LIKE_ASPECTS.map(([aspect, label]) => (
                                  <button
                                    key={aspect}
                                    type="button"
                                    className="pill-xs"
                                    aria-pressed={(aspects[item.id] ?? []).includes(aspect)}
                                    onClick={() => toggleAspect(item.id, aspect)}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
        {signedIn ? <ChannelContextFields context={channelContext} /> : null}
        {signedIn ? <ChannelContextChip context={channelContext} /> : null}
        <Tip text={COMPOSER_HELP.length}>
        <label className="pill">
          <select
            name="lengthKey"
            value={lengthKey}
            onChange={(e) => updateDraft({ lengthKey: e.target.value })}
            aria-label="Video length"
          >
            <option value="auto">Auto length</option>
            <optgroup label="Shorts">
              {LENGTH_PRESETS.filter((x) => x.format === "short").map((x) => (
                <option key={x.key} value={x.key}>
                  Short · {x.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Long-form">
              {LENGTH_PRESETS.filter((x) => x.format === "long").map((x) => (
                <option key={x.key} value={x.key}>
                  Long · {x.label}
                </option>
              ))}
            </optgroup>
          </select>
          <span aria-hidden="true">▾</span>
        </label>
        </Tip>
        {!memory && (
          <button
            type="button"
            className="pill pill-warn"
            onClick={() => updateDraft({ memory: true })}
          >
            Memory off
          </button>
        )}
        {!identity && (
          <button
            type="button"
            className="pill pill-warn"
            onClick={toggleIdentity}
            disabled={identityPending}
          >
            Identity off
          </button>
        )}
        {signedIn && <BestChip offer={best} on={bestOn} onChange={setBestOn} />}
        {signedIn ? (
          <Tip text={COMPOSER_HELP.produce}>
            <ProduceButton filled={canProduce} />
          </Tip>
        ) : (
          <button type="submit" form="home-signin" className="btn-primary composer-signin">
            Sign in to produce <span aria-hidden="true">→</span>
          </button>
        )}
      </div>
      {identityError ? (
        <p role="alert" className="text-xs text-[var(--accent-red)] mt-3">
          {identityError}
        </p>
      ) : null}
    </>
  );
  return (
    <section className="home-field has-grain">
      <BrandLockup size={60} />
      <h1>What are we making?</h1>
      <p>Your YouTube production desk, on your own computer.</p>
      <div className="composer">
        {signedIn ? (
          <form action={makeCut}>{fields}</form>
        ) : (
          <>
            <div>{fields}</div>
            <form id="home-signin" action={signInWithGoogle} hidden />
          </>
        )}
      </div>
      <div className="composer-prompts" aria-label="Starting points">
        {[
          "Explain something I wish I’d known",
          "Turn my notes into a video",
          "Tell a story that changed my mind",
        ].map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => {
              changeTopic(prompt + " — ");
              document.getElementById("desk-topic")?.focus();
            }}
          >
            {prompt}
          </button>
        ))}
      </div>
      {howItWorks ? <HowItWorks dismissible={howItWorks.dismissible} /> : null}
    </section>
  );
}
