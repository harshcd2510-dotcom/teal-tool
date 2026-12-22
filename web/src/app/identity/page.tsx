import { eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppNav, AppShell } from "@/components/app-nav";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { IdentityChip } from "@/components/identity-chip";
import { IdentitySlot } from "@/components/identity-slot";
import { FaceTest } from "@/components/face-test";
import { faceTestIsFree } from "@/lib/identity/face";
import { AvatarTealChat } from "@/components/avatar-teal-chat";
import { channelStepAnswered } from "@/lib/settings/creator-settings";
import { IdentityCards } from "@/components/identity-cards";
import { AVATAR_INTRO, filledKeys, nextStep, progress as avatarProgress } from "@/lib/identity/avatar-teal/plan";
import { VoiceTranscriptPanel } from "@/components/voice-transcript-panel";
import { getDb, schema } from "@/lib/db";
import { identityEngine } from "@/lib/engines/identity";
import {
  FIELDS_BY_CARD,
  IDENTITY_KINDS,
  parseStyleReferences,
  STYLE_REFERENCES_KEY,
  type IdentityCard,
  type IdentityFieldRecord,
  type IdentityKind,
} from "@/lib/identity";
import { getIdentitySettings, listIdentityFields, loadFaceCard, seedYoutubeDerivedField } from "@/lib/identity/store";
import { presignGet, r2Configured } from "@/lib/r2";
import { SectionSwitcher } from "@/components/section-switcher";
import {
  IdentityFieldList,
  IdentityToggles,
  type IdentityFieldView,
} from "@/components/identity-fields";
import { ThumbnailStyleReferenceList } from "@/components/identity-style-references";
import { listIdentityVoice } from "@/lib/voice/store";
import { VoiceProfilePanel } from "@/components/voice-profile-panel";
import { voiceProfileView } from "@/lib/voice/profile-view";
import { getVoiceProfileState } from "@/lib/voice/profile-store";
import { scheduleVoiceProfileRebuild } from "@/lib/voice/profile-schedule";
import { listMyChannels, prepareMyChannels } from "@/lib/reference-library/my-channels";
import { channelHasYouTube } from "@/lib/youtube/connection";

const SLOTS: Array<{ kind: IdentityKind; label: string; hint: string }> = [
  { kind: "front", label: "Front", hint: "Looking at the camera" },
  { kind: "three_quarter", label: "Angle", hint: "Turned about 45°" },
  { kind: "smile", label: "Smile", hint: "Your hook expression" },
];

function viewsFor(card: IdentityCard, stored: IdentityFieldRecord[]): IdentityFieldView[] {
  const byKey = new Map(stored.filter((row) => row.card === card).map((row) => [row.key, row]));
  return FIELDS_BY_CARD[card].map((def) => {
    const row = byKey.get(def.key);
    const value = row?.value;
    return {
      key: def.key,
      label: def.label,
      hint: def.hint,
      kind: def.kind,
      value: Array.isArray(value) ? value.join(", ") : value == null ? "" : String(value),
      provenance: row?.provenance ?? null,
      locked: row?.locked ?? false,
      options: def.options,
      suggestions: def.suggestions,
      placeholder: def.placeholder,
      essential: def.essential,
    };
  });
}

export default async function IdentityPage() {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    return (
      <>
        <AppNav current="identity" />
        <AppShell>
          <main className="app-page space-y-8">
            <header className="page-heading flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1>Identity</h1>
                <p className="text-[var(--text-secondary)]">
                  Make every Video feel like you.
                </p>
              </div>
            </header>
            <SignInPrompt
              title="Your Identity"
              body="Sign in with Google to set up your Creator, Channel, and Style cards."
            />
          </main>
        </AppShell>
      </>
    );
  }

  if (!process.env.DATABASE_URL) redirect("/");

  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);

  if (channel?.title) {
    await seedYoutubeDerivedField({
      userId,
      card: "channel",
      key: "title",
      value: channel.title,
    });
  }

  // "Which channel is yours?": My channels exists (and holds the connected channel) before we count it.
  await prepareMyChannels(db, userId).catch(() => undefined);
  const myChannelsState = {
    connectedTitle: channelHasYouTube(channel) ? (channel?.title ?? null) : null,
    myChannelsCount: (await listMyChannels(db, userId)).length,
    answered: await channelStepAnswered(userId),
  };
  const [refs, settings, storedFields, faceCard] = await Promise.all([
    db.select().from(schema.identityRefs).where(eq(schema.identityRefs.userId, userId)),
    getIdentitySettings(userId),
    listIdentityFields(userId),
    loadFaceCard(userId),
  ]);

  const identity = identityEngine({
    refs: refs.map((ref) => ({ kind: ref.kind, r2Key: ref.r2Key })),
  });

  const byKind = new Map(refs.map((ref) => [ref.kind, ref]));
  const storageReady = r2Configured();

  const previews = Object.fromEntries(
    await Promise.all(
      IDENTITY_KINDS.map(async (kind) => {
        const ref = byKind.get(kind);
        if (!storageReady || !ref) return [kind, null] as const;
        try {
          return [kind, await presignGet(ref.r2Key)] as const;
        } catch {
          return [kind, null] as const;
        }
      }),
    ),
  ) as Record<IdentityKind, string | null>;

  const faceSamples =
    storageReady && faceCard.test?.set === faceCard.setId
      ? (
          await Promise.all(
            (faceCard.test?.keys ?? []).map((key) => presignGet(key, 3600).catch(() => null)),
          )
        ).filter((url): url is string => Boolean(url))
      : [];

  const [voiceRows, voiceState] = await Promise.all([listIdentityVoice(userId), getVoiceProfileState(userId)]);
  const voiceTranscripts = voiceRows.map((row) => ({
    id: row.id,
    filename: row.filename,
    format: row.format,
    cueCount: row.cueCount,
    durationMs: row.durationMs,
    createdAtLabel: row.createdAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }),
  }));

  const channelViews = viewsFor("channel", storedFields);
  const thumbViews = viewsFor("creative_thumb", storedFields);
  const scriptViews = viewsFor("creative_script", storedFields);
  const voiceViews = viewsFor("creative_voice", storedFields);
  // Evidence stored before voice profiles existed: build the first profile now.
  const firstBuild = !voiceState && voiceRows.length > 0;
  if (firstBuild) scheduleVoiceProfileRebuild(userId);
  const voiceProfile = voiceProfileView({
    state: voiceState,
    building: firstBuild,
    sourceIds: voiceRows.map((row) => row.id),
    voiceOn: settings.globalOn && settings.voiceOn,
    fields: storedFields,
  });
  const styleRefs = parseStyleReferences(
    storedFields.find((row) => row.card === "creative_thumb" && row.key === STYLE_REFERENCES_KEY)?.value ??
      null,
  );

  const valueOf = (card: IdentityCard, key: string): string | null => {
    const value = storedFields.find((row) => row.card === card && row.key === key)?.value;
    if (value == null) return null;
    const text = Array.isArray(value) ? value.join(", ") : String(value);
    return text.trim() || null;
  };
  const listOf = (card: IdentityCard, key: string): string[] => {
    const value = storedFields.find((row) => row.card === card && row.key === key)?.value;
    return Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
  };
  const auraFields: Array<[IdentityCard, string]> = [
    ["channel", "tone_boundaries"],
    ...thumbViews.filter((f) => f.essential).map((f) => ["creative_thumb", f.key] as [IdentityCard, string]),
    ...scriptViews.filter((f) => f.essential).map((f) => ["creative_script", f.key] as [IdentityCard, string]),
    ...voiceViews.filter((f) => f.essential).map((f) => ["creative_voice", f.key] as [IdentityCard, string]),
  ];
  const channelEssentials = channelViews.filter((f) => f.essential);
  const vibe = [
    valueOf("channel", "tone_boundaries"),
    valueOf("creative_script", "hook_style") ? `Opens with ${valueOf("creative_script", "hook_style")!.toLowerCase()}` : null,
    valueOf("creative_script", "humour") ? `Humour: ${valueOf("creative_script", "humour")!.toLowerCase()}` : null,
    valueOf("creative_voice", "energy") ? `${valueOf("creative_voice", "energy")} energy` : null,
    valueOf("creative_thumb", "realistic_graphic_balance"),
    valueOf("creative_thumb", "text_amount") ? `Text: ${valueOf("creative_thumb", "text_amount")}` : null,
  ].filter((item): item is string => Boolean(item));
  const filled = filledKeys(storedFields);
  const firstStep = nextStep(filled);

  const creator = (
    <div className="space-y-4">
      {!storageReady && (
        <p className="status-note">Photo uploads are unavailable right now.</p>
      )}
      <div className="id-photos">
        {SLOTS.map((slot) => (
          <IdentitySlot
            key={slot.kind}
            {...slot}
            previewUrl={previews[slot.kind]}
            hasRef={byKind.has(slot.kind)}
            storageReady={storageReady}
          />
        ))}
      </div>
      <FaceTest
        status={faceCard.status}
        samples={faceSamples}
        free={!faceCard.setId || faceTestIsFree(faceCard.setId, faceCard.test)}
        storageReady={storageReady}
      />
    </div>
  );
  const channelCard = (
    <div className="space-y-4">
      <IdentityFieldList card="channel" fields={channelViews} />
      <p className="text-sm text-[var(--text-muted)]">
        How it performs lives in <Link href="/analytics" className="link-quiet">Insights</Link>.
      </p>
    </div>
  );
  const creative = (
    <SectionSwitcher
      label="Style"
      variant="pills"
      sections={[
        {
          id: "thumbnail",
          label: "Thumbnail",
          content: (
            <div className="space-y-8">
              <IdentityFieldList card="creative_thumb" fields={thumbViews} />
              <ThumbnailStyleReferenceList refs={styleRefs} />
            </div>
          ),
        },
        {
          id: "script",
          label: "Script",
          content: <IdentityFieldList card="creative_script" fields={scriptViews} />,
        },
        {
          id: "voice",
          label: "Voice",
          content: (
            <div className="space-y-8">
              <VoiceProfilePanel view={voiceProfile} />
              <VoiceTranscriptPanel transcripts={voiceTranscripts} />
              <section className="vp-picks" aria-labelledby="voice-picks-title">
                <div className="vp-section-head">
                  <div>
                    <h3 id="voice-picks-title">Voice picks</h3>
                    <p>Quick choices Teal also follows.</p>
                  </div>
                </div>
                <IdentityFieldList card="creative_voice" fields={voiceViews} />
              </section>
            </div>
          ),
        },
      ]}
    />
  );
  return (
    <>
      <AppNav current="identity" />
      <AppShell>
        <main className="app-page space-y-8">
          <header className="page-heading flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1>Identity</h1>
              <p className="page-sub">Make every Video feel like you.</p>
            </div>
            <IdentityChip
              ready={identity.ready && faceCard.status === "approved"}
              count={refs.length}
              missing={identity.missing}
            />
          </header>
          <IdentityToggles
            globalOn={settings.globalOn}
            creatorOn={settings.creatorOn}
            channelOn={settings.channelOn}
            thumbOn={settings.thumbOn}
            scriptOn={settings.scriptOn}
            voiceOn={settings.voiceOn}
          />
          <AvatarTealChat
            intro={AVATAR_INTRO}
            firstStep={
              firstStep
                ? {
                    id: firstStep.id,
                    ask: firstStep.ask,
                    chips: firstStep.chips,
                    multi: firstStep.multi,
                    placeholder: firstStep.placeholder,
                  }
                : null
            }
            initialProgress={avatarProgress(filled)}
            channel={myChannelsState}
          />
          <IdentityCards
            creator={{
              photos: IDENTITY_KINDS.map((kind) => previews[kind]),
              photoCount: refs.length,
              usage: valueOf("creative_thumb", "face_usage"),
            }}
            channel={{
              topic: valueOf("channel", "topic"),
              audience: valueOf("channel", "audience"),
              promise: valueOf("channel", "core_promise"),
              formats: listOf("channel", "formats"),
              done: channelEssentials.filter((f) => f.value.trim()).length,
              total: channelEssentials.length,
            }}
            style={{
              vibe,
              colors: valueOf("creative_thumb", "colors_motifs"),
              done: auraFields.filter(([card, key]) => filled.has(`${card}:${key}`)).length,
              total: auraFields.length,
            }}
            editors={{ creator, channel: channelCard, style: creative }}
          />

        </main>
      </AppShell>
    </>
  );
}
