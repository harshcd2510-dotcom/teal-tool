import "server-only";
import { and, desc, eq, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { currentPeriod } from "@/lib/constants";
import { getDb } from "@/lib/db";
import * as schema from "../db/schema.ts";
import {
  budgetCapInr,
  formatInr,
  devCeilingActive,
  roundInr,
  usdInrRate,
  type LlmSpendSnapshot,
} from "../llm/spend.ts";
import { LlmBudgetError, type LlmTask, type LlmTier, type SpendProvider } from "../llm/types.ts";
import { currentMeterUserId } from "./context.ts";
import { UsageLimitError } from "./errors.ts";
import { effectivePlan } from "./plan.ts";
import {
  dayKey,
  LIGHT_DAILY_MICROS,
  LIGHT_TASKS,
  nextPeriodStart,
  nextUtcMidnight,
  PLANS,
  sectionForTask,
  USAGE_SECTIONS,
  usdToMicros,
  type PlanId,
  type UsageSection,
} from "./plans.ts";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Db | Tx;

const e = schema.aiSpendEvents;

export type SpendKey = { provider: SpendProvider; model: string; task: LlmTask; tier: LlmTier };
export type Reservation = { id: string; pool: "usage" | "light" | "system" };
export type PoolStatus = {
  plan: PlanId;
  dayLeftPct: number;
  monthLeftPct: number;
  dayExhausted: boolean;
  monthExhausted: boolean;
  dayResetsAt: Date;
  monthResetsAt: Date;
};

/** What a row costs: estimate while reserved, actual once settled, billed errors only. */
const cost = sql`case
  when ${e.status} = 'reserved' then ${e.estimatedMicros}
  when ${e.status} = 'ok' then coalesce(${e.actualMicros}, ${e.estimatedMicros})
  when ${e.status} = 'error' and ${e.actualMicros} is not null then ${e.actualMicros}
  else 0 end`;

/** Sum of `cost` over the selected rows, optionally only those matching `filter`. */
function counted(filter?: SQL) {
  const where = filter ? sql` filter (where ${filter})` : sql``;
  return sql<number>`coalesce(sum(${cost})${where}, 0)::bigint`.mapWith(Number);
}

/** Start of the dev-ceiling / image-cap window: the last Settings reset, or the epoch. */
const lastReset = sql`(select coalesce(max(${schema.aiSpendResets.at}), 'epoch'::timestamptz) from ${schema.aiSpendResets})`;

function globalCapMicros(): number {
  return usdToMicros(budgetCapInr() / usdInrRate());
}

function microsToInr(micros: number): number {
  return roundInr((micros / 1_000_000) * usdInrRate());
}

const billedImage = and(
  eq(e.provider, "replicate"),
  eq(e.task, "thumbnail"),
  or(eq(e.status, "reserved"), eq(e.status, "ok"), and(eq(e.status, "error"), isNotNull(e.actualMicros))),
);

/**
 * Global limits since the last reset, in one statement: billed image renders (image cap) and, when the
 * dev ceiling is on, everything spent. Without the ceiling only thumbnail rows are read (partial index).
 */
async function globalUsage(db: Reader, withCeiling: boolean): Promise<{ images: number; spent: number }> {
  const [row] = await db
    .select({ images: sql<number>`count(*) filter (where ${billedImage})`.mapWith(Number), spent: counted() })
    .from(e)
    .where(and(sql`${e.createdAt} > ${lastReset}`, withCeiling ? undefined : eq(e.task, "thumbnail")));
  return { images: row?.images ?? 0, spent: row?.spent ?? 0 };
}

function userPool(userId: string, pool: "usage" | "light") {
  return and(eq(e.userId, userId), eq(e.pool, pool));
}

type CreatorUsage = { plan: PlanId; month: number; day: number; light: number };

/** The creator's plan and this month's / today's pool use plus today's light use, in one statement. */
async function creatorUsage(db: Reader, userId: string, now: Date): Promise<CreatorUsage> {
  const period = currentPeriod(now);
  const day = dayKey(now);
  const usage = eq(e.pool, "usage");
  const [row] = await db
    .select({
      plan: sql<string | null>`(select ${schema.users.plan} from ${schema.users} where ${schema.users.id} = ${userId})`,
      email: sql<string | null>`(select ${schema.users.email} from ${schema.users} where ${schema.users.id} = ${userId})`,
      month: counted(and(usage, eq(e.period, period))),
      day: counted(and(usage, eq(e.day, day))),
      light: counted(and(eq(e.pool, "light"), eq(e.day, day))),
    })
    .from(e)
    .where(and(eq(e.userId, userId), or(eq(e.period, period), eq(e.day, day))));
  return {
    plan: effectivePlan(row ?? { plan: null, email: null }),
    month: row?.month ?? 0,
    day: row?.day ?? 0,
    light: row?.light ?? 0,
  };
}

function assertCreatorAllows(usage: CreatorUsage, light: boolean, estimatedMicros: number, now: Date): "usage" | "light" {
  if (light) {
    if (usage.light + estimatedMicros > LIGHT_DAILY_MICROS) throw new UsageLimitError("light", nextUtcMidnight(now));
    return "light";
  }
  const plan = PLANS[usage.plan];
  if (usage.month + estimatedMicros > plan.monthlyMicros) throw new UsageLimitError("month", nextPeriodStart(now));
  if (usage.day + estimatedMicros > plan.dailyMicros) throw new UsageLimitError("day", nextUtcMidnight(now));
  return "usage";
}

/** Transaction-scoped advisory locks, always taken in this order (global → image → creator): no deadlocks. */
const LOCK_GLOBAL = "ai-spend";
const LOCK_IMAGE = "ai-spend:image";
const lockCreator = (userId: string) => `ai-spend:user:${userId}`;

async function lock(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}

/**
 * Checks the image cap, the global ceiling and the creator's pool, then records a reservation, under
 * advisory locks so concurrent calls cannot both pass. Creators lock only themselves; the app-wide lock is
 * taken only while the dev ceiling is on, and the image lock only when an image cap is checked.
 * Settle with settleSpend().
 */
export async function reserveSpend(
  input: SpendKey & { estimatedUsd: number; promptTokens: number; light?: boolean; imageCap?: number | null; free?: boolean },
  now = new Date(),
): Promise<Reservation | "cap"> {
  const userId = currentMeterUserId();
  const estimatedMicros = usdToMicros(input.estimatedUsd);
  const withCeiling = devCeilingActive();
  const withImageCap = input.imageCap != null;
  return getDb().transaction(async (tx) => {
    if (withCeiling) await lock(tx, LOCK_GLOBAL);
    if (withImageCap) await lock(tx, LOCK_IMAGE);
    if (userId) await lock(tx, lockCreator(userId));
    if (withCeiling || withImageCap) {
      const { images, spent } = await globalUsage(tx, withCeiling);
      if (withImageCap && images >= input.imageCap!) return "cap" as const;
      if (withCeiling) {
        const cap = globalCapMicros();
        if (spent + estimatedMicros > cap) {
          throw new LlmBudgetError(
            `LLM budget exhausted (${formatInr(microsToInr(spent))} of ${formatInr(budgetCapInr())}). Set TEAL_LLM_BUDGET_OVERRIDE=1 or reset the ledger in Settings.`,
            microsToInr(Math.max(0, cap - spent)),
            microsToInr(estimatedMicros),
          );
        }
      }
    }
    // `free`: a call we owe the creator (a thumbnail's free retry): kept on their row, never on their pool.
    const pool = input.free
      ? ("system" as const)
      : userId
      ? assertCreatorAllows(await creatorUsage(tx, userId, now), Boolean(input.light), estimatedMicros, now)
      : "system";
    const [row] = await tx
      .insert(e)
      .values({
        userId,
        pool,
        provider: input.provider,
        model: input.model,
        task: input.task,
        tier: input.tier,
        status: "reserved",
        estimatedMicros,
        promptTokens: input.promptTokens,
        period: currentPeriod(now),
        day: dayKey(now),
      })
      .returning({ id: e.id });
    return { id: row!.id, pool };
  });
}

/**
 * Provider spend paid by premium credits (best thumbnails; later Best mode, clips). Pool "credits":
 * counts toward the dev ceiling and cost accounting, not the creator's usage pool. The ceiling check and
 * the insert share the global lock, like reserveSpend, so concurrent renders can't overshoot it.
 * Null when the dev ceiling can't cover the estimate. Settle with settleSpend().
 */
export async function reserveCreditSpend(
  input: { userId: string; provider: SpendProvider; model: string; task: LlmTask; estimatedUsd: number; note: string },
  now = new Date(),
): Promise<string | null> {
  const estimatedMicros = usdToMicros(input.estimatedUsd);
  const withCeiling = devCeilingActive();
  return getDb().transaction(async (tx) => {
    if (withCeiling) {
      await lock(tx, LOCK_GLOBAL);
      const { spent } = await globalUsage(tx, true);
      if (spent + estimatedMicros > globalCapMicros()) return null;
    }
    const [row] = await tx
      .insert(e)
      .values({
        userId: input.userId,
        pool: "credits",
        provider: input.provider,
        model: input.model,
        task: input.task,
        tier: "quality",
        status: "reserved",
        estimatedMicros,
        period: currentPeriod(now),
        day: dayKey(now),
        note: input.note,
      })
      .returning({ id: e.id });
    return row!.id;
  });
}

export async function settleSpend(
  id: string,
  result: { status: "ok" | "error"; actualUsd: number | null; promptTokens?: number; completionTokens?: number; note?: string },
): Promise<boolean> {
  const rows = await getDb()
    .update(e)
    .set({
      status: result.status,
      actualMicros: result.actualUsd == null ? null : usdToMicros(result.actualUsd),
      ...(result.promptTokens != null ? { promptTokens: result.promptTokens } : {}),
      ...(result.completionTokens != null ? { completionTokens: result.completionTokens } : {}),
      note: result.note ?? null,
      settledAt: new Date(),
    })
    .where(and(eq(e.id, id), eq(e.status, "reserved")))
    .returning({ id: e.id });
  return rows.length > 0;
}

export async function recordBlocked(
  input: SpendKey & { estimatedUsd: number; promptTokens: number; note: string },
  now = new Date(),
): Promise<void> {
  const userId = currentMeterUserId();
  await getDb().insert(e).values({
    userId,
    pool: userId ? "usage" : "system",
    provider: input.provider,
    model: input.model,
    task: input.task,
    tier: input.tier,
    status: "blocked",
    estimatedMicros: usdToMicros(input.estimatedUsd),
    promptTokens: input.promptTokens,
    period: currentPeriod(now),
    day: dayKey(now),
    note: input.note,
    settledAt: now,
  });
}

/** Records a call that already finished (no pre-check), metered to the current creator. */
export async function recordSettled(
  input: SpendKey & {
    status: "ok" | "error";
    actualUsd: number | null;
    promptTokens: number;
    completionTokens: number;
    note: string;
  },
  now = new Date(),
): Promise<void> {
  const userId = currentMeterUserId();
  const actualMicros = input.actualUsd == null ? null : usdToMicros(input.actualUsd);
  await getDb().insert(e).values({
    userId,
    pool: userId ? "usage" : "system",
    provider: input.provider,
    model: input.model,
    task: input.task,
    tier: input.tier,
    status: input.status,
    estimatedMicros: actualMicros ?? 0,
    actualMicros,
    promptTokens: input.promptTokens,
    completionTokens: input.completionTokens,
    period: currentPeriod(now),
    day: dayKey(now),
    note: input.note,
    settledAt: now,
  });
}

function statusFrom(usage: CreatorUsage, now: Date): PoolStatus {
  const plan = PLANS[usage.plan];
  const { month, day } = usage;
  const pct = (used: number, limit: number) => Math.max(0, Math.round(100 - (used / limit) * 100));
  return {
    plan: usage.plan,
    // Today can't go past what the month still allows.
    dayLeftPct: pct(Math.max(day, plan.dailyMicros - Math.max(0, plan.monthlyMicros - month)), plan.dailyMicros),
    monthLeftPct: pct(month, plan.monthlyMicros),
    dayExhausted: day >= plan.dailyMicros,
    monthExhausted: month >= plan.monthlyMicros,
    dayResetsAt: nextUtcMidnight(now),
    monthResetsAt: nextPeriodStart(now),
  };
}

export async function poolStatus(userId: string, now = new Date()): Promise<PoolStatus> {
  return statusFrom(await creatorUsage(getDb(), userId, now), now);
}

/** Route choice before reserving: normal pool, light mode (cheapest route), or refuse. */
export async function poolMode(userId: string, task: LlmTask, now = new Date()): Promise<"normal" | "light" | "blocked"> {
  const usage = await creatorUsage(getDb(), userId, now);
  const status = statusFrom(usage, now);
  if (!status.dayExhausted && !status.monthExhausted) return "normal";
  if (!LIGHT_TASKS.includes(task)) return "blocked";
  return usage.light < LIGHT_DAILY_MICROS ? "light" : "blocked";
}

export async function sectionSpendMicros(userId: string, now = new Date()): Promise<Record<UsageSection, number>> {
  const rows = await getDb()
    .select({ task: e.task, total: counted() })
    .from(e)
    .where(and(userPool(userId, "usage"), eq(e.period, currentPeriod(now))))
    .groupBy(e.task);
  const out = Object.fromEntries(USAGE_SECTIONS.map((s) => [s.id, 0])) as Record<UsageSection, number>;
  for (const row of rows) {
    out[sectionForTask(row.task as LlmTask)] += Number(row.total);
  }
  return out;
}

export async function devSpendSnapshot(): Promise<LlmSpendSnapshot> {
  const db = getDb();
  const sinceReset = sql`${e.createdAt} > ${lastReset}`;
  const [totals] = await db
    .select({ spent: counted(), okCalls: sql<number>`count(*) filter (where ${e.status} = 'ok')`.mapWith(Number) })
    .from(e)
    .where(sinceReset);
  const [last] = await db
    .select()
    .from(e)
    .where(and(eq(e.status, "ok"), sinceReset))
    .orderBy(desc(e.createdAt))
    .limit(1);
  const spent = totals?.spent ?? 0;
  const spentInr = microsToInr(spent);
  return {
    capInr: budgetCapInr(),
    spentInr,
    remainingInr: roundInr(Math.max(0, budgetCapInr() - spentInr)),
    override: !devCeilingActive(),
    okCalls: totals?.okCalls ?? 0,
    last: last
      ? {
          at: last.createdAt.toISOString(),
          provider: last.provider as SpendProvider,
          model: last.model,
          task: last.task as LlmTask,
          actualInr: last.actualMicros == null ? null : microsToInr(last.actualMicros),
          estimatedInr: microsToInr(last.estimatedMicros),
        }
      : undefined,
  };
}

export async function resetDevSpend(): Promise<void> {
  await getDb().insert(schema.aiSpendResets).values({});
}

export async function llmCallsAllowed(): Promise<boolean> {
  if (!devCeilingActive()) return true;
  return (await devSpendSnapshot()).remainingInr > 0;
}

export async function billedImageRenders(): Promise<number> {
  return (await globalUsage(getDb(), false)).images;
}
