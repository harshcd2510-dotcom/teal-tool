import { fallbackPackages, fallbackSections } from "../fallback";
import { packageEngine } from "../package";
import { scriptEngine } from "../script";
import { peekRoute } from "../../llm/routes";
import type { LlmSpendSnapshot } from "../../llm/spend";
import { devSpendSnapshot } from "../../metering/ledger";
import type { EngineContext } from "../types";
import { EVAL_FORBIDDEN_NUMBERS } from "./fixtures";
import { judgePackages, judgeSections, usedFallbackPackages, type JudgeFail } from "./judges";

export type PackageEvalRow = {
  name: string;
  task: "package";
  tier: "instant" | "quality";
  route: ReturnType<typeof peekRoute>;
  usedFallback: boolean;
  fails: JudgeFail[];
  titles: string[];
  whySample: string;
  spend: LlmSpendSnapshot;
};

export type ScriptEvalRow = {
  name: string;
  task: "script";
  tier: "instant" | "quality";
  route: ReturnType<typeof peekRoute>;
  usedFallback: boolean;
  fails: JudgeFail[];
  hookSample: string;
  spend: LlmSpendSnapshot;
};

export async function evaluatePackageCase(name: string, ctx: EngineContext): Promise<PackageEvalRow> {
  const tier = ctx.tier ?? "instant";
  const fallback = fallbackPackages(ctx);
  const packages = await packageEngine(ctx);
  const usedFallback = usedFallbackPackages(packages, fallback);
  return {
    name,
    task: "package",
    tier,
    route: peekRoute("package", tier),
    usedFallback,
    fails: judgePackages({
      topic: ctx.topic,
      kind: ctx.kind,
      memoryOn: ctx.channelMemoryOn !== false,
      tier,
      packages,
      fallback,
      forbiddenNumbers: EVAL_FORBIDDEN_NUMBERS,
    }),
    titles: packages.map((row) => `${row.job}: ${row.title}`),
    whySample: packages
      .map((row) => row.why)
      .join("\n")
      .slice(0, 600),
    spend: await devSpendSnapshot(),
  };
}

export async function evaluateScriptCase(name: string, ctx: EngineContext): Promise<ScriptEvalRow> {
  const tier = ctx.tier ?? "instant";
  const fallback = fallbackSections(ctx);
  const sections = await scriptEngine(ctx);
  const usedFallback = sections.every((row, i) => row.fullScript === fallback[i]?.fullScript);
  const hook = sections.find((row) => row.idx === 0);
  return {
    name,
    task: "script",
    tier,
    route: peekRoute("script", tier),
    usedFallback,
    fails: judgeSections({
      topic: ctx.topic,
      title: ctx.selectedPackage?.title,
      sections,
      memoryOn: ctx.channelMemoryOn !== false,
      forbiddenNumbers: EVAL_FORBIDDEN_NUMBERS,
      tier,
      usedFallback,
    }),
    hookSample: `${hook?.title ?? ""} ${hook?.fullScript ?? ""}`.slice(0, 400),
    spend: await devSpendSnapshot(),
  };
}

export function evalPassed(row: { fails: JudgeFail[] }): boolean {
  return row.fails.length === 0;
}
