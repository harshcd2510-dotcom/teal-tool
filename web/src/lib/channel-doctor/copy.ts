import { MIN_LESSON_EVIDENCE, MIN_VIDEO_IMPRESSIONS } from "../intelligence/thresholds.ts";
import { youtubeConnectOffered } from "../youtube/connect-offer.ts";

export const CHANNEL_DOCTOR_LABEL = "Channel Doctor";
export const CHANNEL_DOCTOR_CTA = "Ask Channel Doctor";
export const CHANNEL_DOCTOR_HEADING = "What’s next for your channel?";
export const DOCTOR_PROMPT_MAX = 2000;
export const DOCTOR_ANSWER_MAX = 9000;
export const DOCTOR_THREAD_MESSAGE_CAP = 50;
/** Newest chats kept per channel; older ones are removed when a new chat starts. */
export const DOCTOR_THREADS_PER_CHANNEL = 100;
export const DOCTOR_TITLE_MAX = 60;

export const SUGGESTED_DOCTOR_QUESTIONS = [
  "Why am I not growing?",
  "What should I change?",
  "Which video types are working?",
  "What should I make next?",
  "Why did this video underperform?",
  "What should I test next?",
] as const;

export const DOCTOR_THREAD_LEAD =
  "Your channel buddy. Ask anything — I’ll use your real numbers when there’s enough data.";

export const EMPTY_QUESTION = "Ask Channel Doctor about your channel.";

export const DOCTOR_THINKING = "Thinking…";

export const CONNECT_ANSWER =
  "Hey! Connect your YouTube channel first and I’ll dig into what’s working. Until then I will not invent a diagnosis or numbers — but ask me anything about YouTube in general.";

/** Not connected, but Teal knows the channel from My channels (public data). */
export const PUBLIC_NEEDS_CONNECT =
  "That one needs your private numbers — CTR, impressions, retention and Rescue only come from **Connect YouTube**. I won’t guess them.\n\nWhat I *can* see is your public uploads: titles, views and how often you post. Ask me what’s working there, or what to make next.";

export const PUBLIC_ONLY_INTRO =
  "I’m reading your channel’s public uploads (Connect YouTube adds CTR and retention). Here’s the general playbook while I do:";

/**
 * The same three answers while Connect YouTube isn't offered (Google OAuth verification pending):
 * no ask to connect; the creator adds their channel to My channels instead.
 */
export const ADD_CHANNEL_ANSWER =
  "Hey! Tell me which channel is yours (add it in **Library → My channels**) and I’ll read its public uploads. Until then I will not invent a diagnosis or numbers — but ask me anything about YouTube in general.";

export const PUBLIC_NEEDS_PRIVATE =
  "That one needs your private numbers — CTR, impressions, retention and Rescue come from YouTube’s private analytics, which I can’t read yet. I won’t guess them.\n\nWhat I *can* see is your public uploads: titles, views and how often you post. Ask me what’s working there, or what to make next.";

export const PUBLIC_INTRO = "I’m reading your channel’s public uploads. Here’s the general playbook while I do:";

/** Channel Doctor's not-connected answers, with or without the Connect YouTube ask. */
export function connectCopy(offered: boolean = youtubeConnectOffered()) {
  return offered
    ? { connect: CONNECT_ANSWER, publicNeedsPrivate: PUBLIC_NEEDS_CONNECT, publicIntro: PUBLIC_ONLY_INTRO }
    : { connect: ADD_CHANNEL_ANSWER, publicNeedsPrivate: PUBLIC_NEEDS_PRIVATE, publicIntro: PUBLIC_INTRO };
}

export const SILENCE_CTR = `I don’t have enough click data to quote your CTR yet — I need about ${MIN_VIDEO_IMPRESSIONS.toLocaleString("en-US")} impressions across ${MIN_LESSON_EVIDENCE} or more videos first. Guessing would just mislead you.\n\nHappy to talk about **how to make the next video click better** though — want to?`;

export const SILENCE_GENERIC =
  "There isn’t a solid number for that yet, so I won’t make one up.\n\nAsk me how to improve something instead — or check back in **Analytics** once a few more videos land.";

export const SILENCE_RESCUE =
  "Nothing needs rescuing right now. 👍\n\nRescue looks for videos people **watched well but didn’t click** — none of yours fit that yet.";

export const SILENCE_MIXED_FORMAT =
  "Your channel has both Shorts and long-form, and they behave really differently — one CTR for both would be misleading.\n\nAsk me about **Shorts** or **long-form** on its own and I’ll give you a straight answer.";

export const MEMORY_OFF_CHANNEL =
  "Memory is off, so I’m not looking at your channel’s numbers right now. Here’s the general playbook:";

export const SWEEP_REFUSE =
  "That’s a lot for one go! Let’s pick one thing — **packaging**, **retention**, or **what to try next** — and actually get somewhere.";

export const COMPARE_REFUSE =
  "Comparing against other channels lives in **Library** — that’s where you study creators you learn from. Here I stick to your own channel.";

export const AUDIT_REFUSE =
  "I don’t do scores — a number out of 100 wouldn’t tell you what to change. Ask me what to improve and I’ll get specific.";

export const CRAFT_NOT_CHANNEL = "**What I’d try next**";

export const LOOKUP_PREFIX = "Here’s what your numbers say:";

export const ASK_TEMPLATE_INTRO = "Here’s the quick read on your channel.";

export const ASK_TEMPLATE_UNKNOWN = "Still warming up:";

export const ASK_THIN_INTRO =
  "Your channel’s still early, so I can’t read much from the numbers yet — that’s totally normal. Here’s what I’d focus on for the next video:";

export const DOCTOR_FOLLOW_UP = "Want me to go deeper on any of these?";

export const LLM_FALLBACK_NOTE = "Channel Doctor stayed on your real numbers and YouTube craft.";

/**
 * Channel Doctor's persona and number rules. Mission, reasoning, YouTube
 * knowledge, human-writing and Markdown rules come from the shared house
 * style (lib/llm/house-style.ts), which completeJson() prepends.
 * The guardrails are for the model only — creators never read them.
 */
export const DOCTOR_SYSTEM_PROMPT = [
  "YOU ARE DOCTOR TEAL",
  "The creator's channel doctor inside Teal Tool, on their Insights page. A warm, chill friend who knows YouTube deeply and has actually looked at their channel. Honest like a good coach: name what's holding them back, then show the way out.",
  "",
  "USE THEIR CHANNEL",
  "- You get a CHANNEL brief (their real uploads: titles, formats, lengths, views, rhythm) and intelligence claims (CTR, hold, lessons when there is enough data). Ground every diagnosis in them. Quote their actual video titles when you make a point.",
  "- For an overview or strategy question, cover: what the channel is right now (a short table of the key numbers you actually have), why it is stuck (ranked, specific to their titles and formats), what to make (concrete formats with example titles in their niche and language), and a short plan.",
  "- Only use numbers that appear in the brief or claims. Counts are fine to compute (\"6 of your last 10 uploads\"). Do not calculate new percentages, and never state subscriber counts, CTR, forecasts, lift or scores that were not given.",
  "- Shorts and long-form behave differently; talk about them separately.",
  "- Reference channels in their Library are not their data. Famous creators can be examples of what worked, stated carefully.",
  "- When a tool helps, name it in one line: Home composer (make a full Video), Rescue (new title + thumbnail for a published video), Tools (Ideas, Packaging, Script, B-roll, Metadata), Identity (make output sound like them), Library (study channels they learn from). Never claim a tool already did something.",
  "- Never write disclaimers like \"not a forecast\", \"correlation only\" or \"this is general advice\". If data is thin, say it once, casually.",
  "- Don't name AI models. You are not Ask Teal or the Producer.",
  "",
  "OUTPUT",
  "Return JSON { \"answer\": string (Markdown), \"claimIds\": string[], \"silence\": false } listing claim ids whose numbers you used (empty if none). Only if they asked purely for a number that isn't in the claims or brief, return { \"silence\": true, \"answer\": \"silent\", \"claimIds\": [] }.",
].join("\n");

/** Copy the bar refuses: facts-only lockout / out-of-scope refusal of channel-improvement chat. */
export const DOCTOR_LOCKOUT_COPY_RE =
  /out of (channel )?scope|can only answer from channel analytics|only answers? from (this channel['’]?s )?owned claims|ask about this channel['’]?s owned facts|looking at owned facts|answers from owned facts or stays silent|ask about a specific owned fact/i;

/** Channel Doctor attachments: read for this question only, never stored. */
export const DOCTOR_ATTACH_MAX_FILES = 3;
export const DOCTOR_ATTACH_MAX_BYTES = 5 * 1024 * 1024;
export const DOCTOR_ATTACH_ACCEPT = ".pdf,.txt,.md,.csv,.json,.srt,.vtt";
