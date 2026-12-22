/**
 * Loads one made-up sample Video so you can see a finished example without any AI or account.
 * Everything in it is invented for the demo: the channel, the script and the notes.
 *
 *   npm run sample                      for local mode (no sign-in)
 *   npm run sample -- --email you@x.com  for an install with Google sign-in (attach it to that account)
 *
 * Running it again replaces the sample; your own Videos are never touched.
 */
import { config } from "dotenv";
import postgres from "postgres";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

const SAMPLE_ID = "sample-video-fried-rice";
const LOCAL_USER_ID = "local-user";

const sections = [
  {
    title: "The takeout taste test",
    estS: 30,
    talkingPoints: "Open on the finished plate. Say the promise: takeout-style fried rice in 15 minutes. Name the three things that make it work.",
    fullScript:
      "This is fried rice I made in fifteen minutes, in a normal pan, on a normal stove. And it tastes like the place down the street. There are only three things that make the difference: cold rice, a very hot pan, and adding the sauce at the right moment. Let me show you all three.",
    visualCue: "Close-up of the finished plate, steam rising, then a quick cut to your face.",
  },
  {
    title: "Why your fried rice goes mushy",
    estS: 45,
    talkingPoints: "Fresh rice is too wet. Day-old rice dries out so each grain fries. No leftovers? Spread fresh rice on a tray and chill it for 20 minutes.",
    fullScript:
      "Most home fried rice is soft and clumpy, and it's not your fault. Fresh rice is full of water, so it steams in the pan instead of frying. Rice from yesterday has dried out, so every grain can crisp up on its own. No leftovers? Cook the rice, spread it thin on a tray, and put it in the fridge for twenty minutes. That gets you most of the way there.",
    visualCue: "Side by side: a clump of fresh rice and loose day-old rice pressed between your fingers.",
  },
  {
    title: "Heat first, then everything else",
    estS: 60,
    talkingPoints: "Preheat the pan until a drop of water skitters. Oil, then egg, then rice. Keep it moving. Small batches if your pan is small.",
    fullScript:
      "Put your pan on high and leave it alone for two full minutes. When a drop of water skitters across the surface, it's ready. Now a spoon of oil, then the egg. Scramble it fast and push it to the side. In goes the rice. Press it flat, let it sit for thirty seconds so it toasts, then toss. If your pan is small, cook in two batches. A crowded pan cools down, and a cool pan makes mush.",
    visualCue: "Top-down shot of the pan: water drop test, egg, rice pressed flat, then the toss.",
  },
  {
    title: "The sauce moment",
    estS: 45,
    talkingPoints: "Sauce goes around the edge of the pan, not on the rice. It sizzles and caramelises. Then spring onions, done.",
    fullScript:
      "Here's the part restaurants don't tell you. Don't pour soy sauce on top of the rice. Pour it around the hot edge of the pan. It hits the metal, sizzles, and caramelises for a second before it coats the rice. That's the smoky takeout flavour. Toss once more, throw in the spring onions, and turn off the heat.",
    visualCue: "Slow-motion of the sauce hitting the pan edge and sizzling.",
  },
  {
    title: "Your one thing to try",
    estS: 20,
    talkingPoints: "If you only change one thing tonight, use cold rice. Ask viewers what they add to theirs.",
    fullScript:
      "If you only change one thing tonight, make it the cold rice. Try it once and tell me in the comments what you add to yours. I'm always looking for the next upgrade.",
    visualCue: "Back to the plate, one bite to camera.",
  },
];

function clock(totalS: number): string {
  const m = Math.floor(totalS / 60);
  const s = totalS % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const promise = "Takeout-style fried rice at home in 15 minutes, with one pan";

const research = {
  brief: {
    what: "A short cooking video: restaurant-style fried rice at home",
    audience: "Home cooks who tried fried rice and got something soft and bland",
    promise,
    angle: "Three small fixes, not a new recipe",
    format: "long",
    length: "About 3 minutes",
  },
  summary: [
    "This is a made-up sample project. The notes below were written by hand for the demo, not found by an AI.",
    "Home fried rice usually fails for three reasons: the rice is too wet, the pan is not hot enough, and the sauce goes straight onto the rice.",
  ],
  keyPoints: [
    "Use cold, day-old rice, or chill fresh rice on a tray for 20 minutes.",
    "Preheat the pan until a drop of water skitters, and don't crowd it.",
    "Pour the sauce around the hot edge of the pan so it caramelises.",
  ],
  viewerQuestions: [
    "Can I use fresh rice?",
    "What if I don't have a wok?",
    "Which soy sauce should I buy?",
  ],
  relatedVideos: [],
  usefulMaterial: [
    { type: "Fact", content: "Chilled cooked rice loses surface moisture, so the grains separate and fry instead of steaming.", source: "Sample notes (made up for this demo)" },
    { type: "Story", content: "The first time I made it with fresh rice it turned into porridge. The next day, with leftovers, it worked.", source: "Sample notes (made up for this demo)" },
    { type: "Counterpoint", content: "Some cooks say fresh rice works if you rinse it well and cook it a little dry.", source: "Sample notes (made up for this demo)" },
  ],
  ideasAndAngles: [
    "A side-by-side taste test: fresh rice vs day-old rice.",
    "A one-pan, no-wok version for small kitchens.",
  ],
  sources: [],
  risks: ["Don't promise an exact restaurant copy. Say 'tastes like takeout', not 'the same as'."],
};

const editPlan = {
  rows: sections.map((section, idx) => {
    const startS = sections.slice(0, idx).reduce((sum, s) => sum + s.estS, 0);
    return {
      timeLabel: `${clock(startS)}–${clock(startS + section.estS)}`,
      beat: section.title,
      speakRef: `→ Script · ${section.title}`,
      onScreen: section.visualCue,
      capture: `film: ${section.visualCue}`,
      resources: "",
      motionCue: idx === 0 ? "Hold on the plate, then a gentle punch-in as you say the promise" : "Cut on the action",
    };
  }),
};

const titles = [
  { slot: "a", job: "browse", title: "Fried rice that tastes like takeout (15 minutes)", text: "COLD RICE", recommended: true,
    why: "Leads with the result people want and how fast it is." },
  { slot: "b", job: "returning", title: "Why your fried rice is always mushy", text: "STOP THIS", recommended: false,
    why: "Speaks to people who already tried and failed." },
  { slot: "c", job: "search", title: "How to make fried rice at home without a wok", text: "NO WOK?", recommended: false,
    why: "Matches what people type into search." },
];

const chapters = sections
  .map((section, idx) => `${clock(sections.slice(0, idx).reduce((sum, s) => sum + s.estS, 0))} ${section.title}`)
  .join("\n");

const kit = {
  title: titles[0].title,
  description: `Fried rice that tastes like takeout, made at home in 15 minutes with one pan.\n\nThe three fixes:\n• Cold rice (or fresh rice chilled for 20 minutes)\n• A properly hot pan\n• Sauce around the edge, not on top\n\nChapters\n${chapters}\n\n(This is a made-up sample project that ships with Teal Tool.)`,
  chapters,
  tags: ["fried rice", "easy fried rice", "takeout at home", "15 minute dinner", "home cooking", "egg fried rice"],
  checklist: ["Paste title", "Upload thumbnail", "Paste description + chapters", "Add tags in Studio (list below)", "Set audience / made for kids", "Visibility"],
  sources: null,
};

function stage(at: Date) {
  return { error: null, status: "ready", attempt: 1, quality: { fixes: 0, notes: ["sample project"], source: "teal" }, startedAt: at.toISOString(), finishedAt: at.toISOString() };
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required (copy .env.example to .env.local)");
  const emailIdx = process.argv.indexOf("--email");
  const email = emailIdx >= 0 ? process.argv[emailIdx + 1] : undefined;

  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    let userId = LOCAL_USER_ID;
    if (email) {
      const [row] = await sql<{ id: string }[]>`SELECT id FROM "user" WHERE email = ${email} LIMIT 1`;
      if (!row) throw new Error(`No account with that email yet. Sign in once, then run this again.`);
      userId = row.id;
    } else {
      await sql`INSERT INTO "user" (id, name) VALUES (${LOCAL_USER_ID}, 'You') ON CONFLICT (id) DO NOTHING`;
    }

    const now = new Date();
    const totalWords = sections.reduce((sum, s) => sum + s.fullScript.split(/\s+/).length, 0);
    await sql.begin(async (tx) => {
      await tx`DELETE FROM videos WHERE id = ${SAMPLE_ID}`;
      await tx`
        INSERT INTO videos (id, user_id, kind, status, topic_input, notes, generation_tier, channel_memory_on,
          target_length_key, target_word_count, contract_json, research_json, edit_plan_json, kit_json,
          library_selection_json, produce_progress_json, created_at, updated_at)
        VALUES (${SAMPLE_ID}, ${userId}, 'next', 'cut_ready', ${"Sample: fried rice that tastes like takeout"},
          ${"Made-up sample project. Nothing here came from an AI or a real channel."}, 'instant', false,
          'auto', ${totalWords},
          ${sql.json({ promise, audience: research.brief.audience, angle: research.brief.angle, format: "long", durationHint: "About 3 minutes", targetWordCount: totalWords, channelMemoryOn: false })},
          ${sql.json(research)}, ${sql.json(editPlan)}, ${sql.json(kit)},
          ${sql.json({ aspects: {}, itemIds: [], collectionIds: [] })},
          ${sql.json({ runId: "sample", stages: { research: stage(now), thumbnail: stage(now), script: stage(now), edit: stage(now), kit: stage(now) } })},
          ${now}, ${now})`;
      let chosenId = "";
      for (const t of titles) {
        const id = `${SAMPLE_ID}-${t.slot}`;
        if (t.recommended) chosenId = id;
        await tx`
          INSERT INTO packages (id, video_id, slot, title, job, why, recommended, chosen, thumb_spec_json)
          VALUES (${id}, ${SAMPLE_ID}, ${t.slot}, ${t.title}, ${t.job}, ${t.why}, ${t.recommended}, ${t.recommended},
            ${sql.json({
              slot: t.slot,
              promise: t.why,
              refKeys: [],
              identity: "graphic_only",
              renderer: "none",
              composition: "A steaming plate of fried rice filling the right half, big bold text on the left.",
              textOnThumb: t.text,
              renderStatus: "deferred",
              genInstructions: `16:9 thumbnail for "${t.title}". Bold text: ${t.text}.`,
            })})`;
      }
      await tx`UPDATE videos SET selected_package_id = ${chosenId} WHERE id = ${SAMPLE_ID}`;
      let startS = 0;
      for (const [idx, s] of sections.entries()) {
        await tx`
          INSERT INTO sections (id, video_id, idx, start_label, est_s, title, talking_points, full_script, visual_cue, locked)
          VALUES (${`${SAMPLE_ID}-s${idx}`}, ${SAMPLE_ID}, ${idx}, ${clock(startS)}, ${s.estS}, ${s.title},
            ${s.talkingPoints}, ${s.fullScript}, ${s.visualCue}, false)`;
        startS += s.estS;
      }
    });
    console.log("Sample Video loaded. Open the app and look in My Work, or go to /videos/" + SAMPLE_ID);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
