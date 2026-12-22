/**
 * Request classification for Auto routing: Jev classifies, our code routes.
 *
 * Jev is TypeSafe's System One model on OpenRouter: it returns calibrated probabilities over typed
 * labels, not text. We ask three questions (task, stakes, needs_web) and route in code. When there is
 * no key, Jev errors, times out or is unsure, a deterministic heuristic answers instead — a routing
 * label must never block or noticeably slow a creator's call.
 */
import { openRouterProviderPreferences } from "./chat-payload.ts";
import { JEV_TASK_LABELS, ROUTE_STAKES, type JevTaskLabel, type RouteStakes } from "./route-table.ts";

export type RouteLabels = {
  task: JevTaskLabel;
  stakes: RouteStakes;
  needsWeb: boolean;
  /** Probability of the chosen task label (heuristic: fixed). */
  confidence: number;
  source: "jev" | "heuristic";
  /** What OpenRouter billed for this Jev call (`usage.cost`), when the response says. */
  costUsd?: number;
};

export interface RouterClassifier {
  readonly name: string;
  classify(text: string, signal?: AbortSignal): Promise<RouteLabels>;
}

export const JEV_DEFAULT_MODEL = "typesafe/jev-1.13";
export const JEV_ENDPOINT = "https://openrouter.ai/api/v1/systemone";
export const JEV_DEFAULT_TIMEOUT_MS = 700;
/** Below this, a label is not trusted: the request goes to the plan's normal route. */
export const MIN_CONFIDENCE = 0.5;
const STATE_MAX_CHARS = 4000;

const TASK_CRITERIA: Record<JevTaskLabel, string> = {
  script: "Writing or rewriting spoken video script: hooks, intros, sections, outros, voice-over",
  creative: "Ideas and packaging: video ideas, titles, thumbnail concepts, names, angles",
  strategy: "Channel strategy and analysis: growth, niche, audience, analytics, what to make next, decisions",
  chat: "Conversation, feedback or general questions that need a thoughtful reply",
  quick: "A short factual answer, greeting, thanks or a tiny edit",
};

const STAKES_CRITERIA: Record<RouteStakes, string> = {
  low: "Casual or minor; a rough answer is fine",
  medium: "Normal creator work; quality matters",
  high: "A big decision or a piece that shapes the channel (launch, pivot, sponsor deal, flagship video)",
};

const NEEDS_WEB_INSTRUCTIONS =
  "Does a good answer need current information from the web (news, trends, recent events, live numbers)?";

type Distribution = Record<string, number>;

function distributionOf(answer: unknown): Distribution | null {
  if (!answer || typeof answer !== "object") return null;
  const value = answer as Record<string, unknown>;
  const numbers = (input: unknown): Distribution | null => {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    const out: Distribution = {};
    for (const [key, prob] of Object.entries(input as Record<string, unknown>)) {
      if (typeof prob === "number" && Number.isFinite(prob)) out[key] = prob;
    }
    return Object.keys(out).length > 0 ? out : null;
  };
  // { type: "choice", choice: { label: p, … } } or { choice: "label", probabilities: {…} | probability }.
  const fromChoice = numbers(value.choice);
  if (fromChoice) return fromChoice;
  const fromProbabilities = numbers(value.probabilities);
  if (fromProbabilities) return fromProbabilities;
  if (typeof value.choice === "string") {
    const p = typeof value.probability === "number" ? value.probability : typeof value.confidence === "number" ? value.confidence : 1;
    return { [value.choice]: p };
  }
  return null;
}

function pick<L extends string>(answer: unknown, labels: readonly L[]): { label: L; p: number } | null {
  const dist = distributionOf(answer);
  if (!dist) return null;
  let best: { label: L; p: number } | null = null;
  for (const label of labels) {
    const p = dist[label];
    if (typeof p === "number" && (!best || p > best.p)) best = { label, p };
  }
  return best;
}

function noulOf(answer: unknown): number | null {
  if (typeof answer === "number") return answer;
  if (!answer || typeof answer !== "object") return null;
  const value = answer as Record<string, unknown>;
  if (typeof value.noul === "number") return value.noul;
  if (typeof value.probability === "number") return value.probability;
  return null;
}

/** Jev `answers` → route labels, or null when the task answer is unusable. */
export function parseJevAnswers(answers: unknown): RouteLabels | null {
  if (!answers || typeof answers !== "object") return null;
  const a = answers as Record<string, unknown>;
  const task = pick(a.task, JEV_TASK_LABELS);
  if (!task) return null;
  const stakes = pick(a.stakes, ROUTE_STAKES);
  const web = noulOf(a.needs_web);
  return {
    task: task.p >= MIN_CONFIDENCE ? task.label : "chat",
    stakes: stakes && stakes.p >= MIN_CONFIDENCE ? stakes.label : "medium",
    needsWeb: web != null && web >= 0.5,
    confidence: task.p,
    source: "jev",
  };
}

export function jevClassifier(options: {
  apiKey: string;
  model?: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}): RouterClassifier {
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  return {
    name: "jev",
    async classify(text, signal) {
      const provider = openRouterProviderPreferences();
      const response = await doFetch(options.endpoint ?? JEV_ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: options.model ?? JEV_DEFAULT_MODEL,
          // Same no-retention routing as chat (System One honours OpenRouter provider preferences).
          ...(provider ? { provider } : {}),
          state: text.slice(0, STATE_MAX_CHARS),
          questions: {
            task: { type: "choice", instructions: "What kind of help is this YouTube creator asking for?", criteria: TASK_CRITERIA },
            stakes: { type: "choice", instructions: "How much does a great answer matter to the creator's channel?", criteria: STAKES_CRITERIA },
            needs_web: { type: "noul", instructions: NEEDS_WEB_INSTRUCTIONS },
          },
        }),
        signal,
      });
      if (!response.ok) throw new Error(`Jev request failed (${response.status})`);
      const payload = (await response.json()) as { answers?: unknown; usage?: { cost?: unknown } };
      const labels = parseJevAnswers(payload?.answers);
      if (!labels) throw new Error("Jev returned no usable answer");
      const cost = payload?.usage?.cost;
      return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? { ...labels, costUsd: cost } : labels;
    },
  };
}

const SCRIPT = /\b(script|hook|intro|outro|voice ?-?over|talking points|cold open|section|rewrite (the|my) (video|opening))\b/;
const CREATIVE = /\b(titles?|thumbnails?|names?|ideas?|brainstorm|tagline|caption|angles?|catchy|punchy|concepts?)\b/;
const STRATEGY =
  /\b(strategy|grow(th)?|niche|pivot|plan|schedule|monetiz\w*|audience|retention|ctr|views|subscribers?|algorithm|should i|competitors?|positioning|brand|analytics|what (should|to) (i )?(make|post) next)\b|why (is|are|did|do|does) my\b/;
const QUICK = /^(hi|hey|hello|thanks|thank you|thx|ok|okay|cool|great|yes|no|got it)\b/;
const HIGH = /\b(launch|relaunch|rebrand|pivot|sponsor\w*|deal|contract|quit|full[- ]time|whole channel|big decision|important|flagship)\b/;
const WEB = /\b(latest|news|today|tonight|this week|this month|right now|current(ly)?|trending|recent(ly)?|20[2-3]\d|just (announced|released))\b/;

export function heuristicClassifier(): RouterClassifier {
  return {
    name: "heuristic",
    async classify(raw) {
      const text = raw.trim().toLowerCase();
      const short = text.length < 40;
      const task: JevTaskLabel = SCRIPT.test(text)
        ? "script"
        : CREATIVE.test(text)
          ? "creative"
          : STRATEGY.test(text)
            ? "strategy"
            : QUICK.test(text) && short
              ? "quick"
              : "chat";
      const stakes: RouteStakes = HIGH.test(text) || text.length > 1200 ? "high" : task === "quick" || short ? "low" : "medium";
      return { task, stakes, needsWeb: WEB.test(text), confidence: 0.6, source: "heuristic" };
    },
  };
}

function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

/** Jev when an OpenRouter key is set (and TEAL_JEV is not "0"); otherwise null (heuristic only). */
export function defaultRouterClassifier(): RouterClassifier | null {
  if (env("TEAL_JEV") === "0") return null;
  const apiKey = env("OPENROUTER_API_KEY");
  if (!apiKey) return null;
  return jevClassifier({ apiKey, model: env("TEAL_JEV_MODEL") ?? JEV_DEFAULT_MODEL });
}

function timeoutMsFromEnv(): number {
  const raw = Number(env("TEAL_JEV_TIMEOUT_MS"));
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 5000) : JEV_DEFAULT_TIMEOUT_MS;
}

/** Labels for one request. Never throws; never waits longer than the timeout for Jev. */
export async function classifyForRouting(
  text: string,
  options: { classifier?: RouterClassifier | null; timeoutMs?: number } = {},
): Promise<RouteLabels> {
  const heuristic = heuristicClassifier();
  const classifier = options.classifier === undefined ? defaultRouterClassifier() : options.classifier;
  if (!classifier || !text.trim()) return heuristic.classify(text);
  const timeoutMs = options.timeoutMs ?? timeoutMsFromEnv();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      classifier.classify(text, controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("Jev timed out"));
        }, timeoutMs);
      }),
    ]);
  } catch {
    return heuristic.classify(text);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
