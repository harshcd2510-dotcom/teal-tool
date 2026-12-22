import assert from "node:assert/strict";
import test from "node:test";
import { asc, desc, gt } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { usdToMicros } from "../metering/plans.ts";
import { devSpendSnapshot as readLlmSpendSnapshot, resetDevSpend as resetLlmSpendLedger } from "../metering/ledger.ts";
import { completeJson } from "./complete.ts";
import { LlmBudgetError } from "./types.ts";

const PROVIDER_KEYS = ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "OPENAI_BASE_URL"] as const;
const ROUTER_ENV = [
  ...PROVIDER_KEYS,
  "TEAL_LLM_BUDGET_INR",
  "TEAL_LLM_BUDGET_OVERRIDE",
  "TEAL_LLM_PROVIDER",
  "TEAL_LLM_MODEL",
  "TEAL_LLM_BASE_URL",
  "TEAL_LLM_TASK_SCRIPT_PROVIDER",
  "TEAL_LLM_TASK_PACKAGE_PROVIDER",
] as const;

function withLlmTestEnv(overrides: Record<string, string | undefined>, run: () => Promise<void>) {
  const saved: Record<string, string | undefined> = {};
  for (const key of ROUTER_ENV) saved[key] = process.env[key];
  for (const key of Object.keys(overrides)) {
    if (!(key in saved)) saved[key] = process.env[key];
  }
  for (const key of Object.keys(saved)) delete process.env[key];
  process.env.TEAL_LLM_BUDGET_INR = "0.01";
  process.env.DEEPSEEK_API_KEY = "sk-test";
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return run().finally(async () => {
    await resetLlmSpendLedger().catch(() => undefined);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

/** Ledger rows since the last reset, oldest first. */
async function ledgerEntries() {
  const db = getDb();
  const [reset] = await db
    .select({ at: schema.aiSpendResets.at })
    .from(schema.aiSpendResets)
    .orderBy(desc(schema.aiSpendResets.at))
    .limit(1);
  const rows = await db
    .select()
    .from(schema.aiSpendEvents)
    .where(gt(schema.aiSpendEvents.createdAt, reset?.at ?? new Date(0)))
    .orderBy(asc(schema.aiSpendEvents.createdAt));
  return { entries: rows.map((r) => ({ status: r.status, note: r.note ?? undefined, provider: r.provider, actualMicros: r.actualMicros })) };
}

test("completeJson records blocked spend and throws when budget is exhausted", async () => {
  await withLlmTestEnv({}, async () => {
    await resetLlmSpendLedger();
    await assert.rejects(
      () =>
        completeJson({
          system: "Return JSON",
          user: "x".repeat(8000),
          schemaName: "demo",
          task: "package",
          tier: "instant",
        }),
      (error: unknown) => {
        assert.ok(error instanceof LlmBudgetError);
        return true;
      },
    );
    const ledger = await ledgerEntries();
    assert.equal(ledger.entries.length, 1);
    assert.equal(ledger.entries[0]?.status, "blocked");
    assert.match(ledger.entries[0]?.note ?? "", /refused before provider call/);
  });
});

test("JR7 budget refuse does not call the provider", async () => {
  await withLlmTestEnv({}, async () => {
    await resetLlmSpendLedger();
    let fetches = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetches += 1;
      return new Response("nope", { status: 500 });
    }) as typeof fetch;
    try {
      await assert.rejects(
        () =>
          completeJson({
            system: "Return JSON",
            user: "x".repeat(8000),
            schemaName: "demo",
            task: "doctor",
          }),
        (error: unknown) => error instanceof LlmBudgetError,
      );
      assert.equal(fetches, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("completeJson records provider HTTP failures without charging ok spend", async () => {
  await withLlmTestEnv({ TEAL_LLM_BUDGET_INR: "400" }, async () => {
    await resetLlmSpendLedger();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response("rate limited", { status: 429 })) as typeof fetch;
    try {
      await assert.rejects(
        () =>
          completeJson({
            system: "Return JSON",
            user: "Topic: test",
            schemaName: "demo",
            task: "ask_classify",
            tier: "instant",
          }),
        /LLM request failed \(429\)/,
      );
      const ledger = await ledgerEntries();
      assert.equal(ledger.entries[0]?.status, "error");
      assert.match(ledger.entries[0]?.note ?? "", /429/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("JR6 completeJson tries cheaper after primary HTTP failure", async () => {
  await withLlmTestEnv(
    {
      TEAL_LLM_BUDGET_INR: "400",
      OPENAI_API_KEY: "sk-openai",
    },
    async () => {
      await resetLlmSpendLedger();
      const originalFetch = globalThis.fetch;
      const urls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        if (url.includes("deepseek")) {
          return new Response("rate limited", { status: 429 });
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;
      try {
        const result = await completeJson<{ ok: boolean }>({
          system: "Return JSON",
          user: "Topic: test",
          schemaName: "demo",
          task: "research",
          tier: "quality",
        });
        assert.equal(result.ok, true);
        assert.equal(urls.length, 2);
        assert.match(urls[0] ?? "", /deepseek/);
        assert.match(urls[1] ?? "", /openai/);
        const ledger = await ledgerEntries();
        assert.equal(ledger.entries.length, 2);
        assert.equal(ledger.entries[0]?.status, "error");
        assert.equal(ledger.entries[0]?.provider, "deepseek");
        assert.match(ledger.entries[0]?.note ?? "", /trying cheaper/);
        assert.equal(ledger.entries[1]?.status, "ok");
        assert.equal(ledger.entries[1]?.provider, "openai");
        assert.match(ledger.entries[1]?.note ?? "", /cheaper fallback/);
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );
});

test("completeJson rejects invalid JSON payloads after a successful HTTP response", async () => {
  await withLlmTestEnv({ TEAL_LLM_BUDGET_INR: "400" }, async () => {
    await resetLlmSpendLedger();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "not json at all" } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch;
    try {
      await assert.rejects(
        () =>
          completeJson<{ ok: boolean }>({
            system: "Return JSON",
            user: "Topic: test",
            schemaName: "demo",
            task: "ask_classify",
            tier: "instant",
          }),
        /invalid JSON/,
      );
      const ledger = await ledgerEntries();
      assert.equal(ledger.entries[0]?.status, "error");
      assert.match(ledger.entries[0]?.note ?? "", /invalid json/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("budget refuse on an expensive primary still tries a cheaper candidate that fits", async () => {
  await withLlmTestEnv(
    {
      TEAL_LLM_BUDGET_INR: "0.40",
      OPENAI_API_KEY: "sk-openai",
      TEAL_LLM_TASK_PACKAGE_PROVIDER: "openai",
      TEAL_LLM_TASK_PACKAGE_MODEL: "gpt-4.1-mini",
      TEAL_LLM_TASK_PACKAGE_INPUT_USD_PER_MILLION: "20",
      TEAL_LLM_TASK_PACKAGE_OUTPUT_USD_PER_MILLION: "80",
    },
    async () => {
      await resetLlmSpendLedger();
      const originalFetch = globalThis.fetch;
      const urls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;
      try {
        const result = await completeJson<{ ok: boolean }>({
          system: "Return JSON",
          user: "x".repeat(8000),
          schemaName: "demo",
          task: "package",
          tier: "quality",
        });
        assert.equal(result.ok, true);
        assert.equal(urls.length, 1);
        assert.match(urls[0] ?? "", /deepseek/);
        const ledger = await ledgerEntries();
        assert.equal(ledger.entries[0]?.status, "blocked");
        assert.equal(ledger.entries[0]?.provider, "openai");
        assert.equal(ledger.entries[1]?.status, "ok");
        assert.equal(ledger.entries[1]?.provider, "deepseek");
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );
});

test("completeJson throws when no provider key is configured", async () => {
  await withLlmTestEnv({ DEEPSEEK_API_KEY: undefined }, async () => {
    await assert.rejects(
      () =>
        completeJson({
          system: "Return JSON",
          user: "Topic: test",
          schemaName: "demo",
          task: "package",
        }),
      /No LLM provider key is set/,
    );
  });
});


test("billed invalid content reduces the budget before fallback", async () => {
  await withLlmTestEnv({ TEAL_LLM_BUDGET_INR: "0.4", OPENAI_API_KEY: "sk-openai" }, async () => {
    await resetLlmSpendLedger();
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return Response.json({ choices: [{ message: { content: "invalid" } }], usage: { prompt_tokens: 10, completion_tokens: 2500 } });
    }) as typeof fetch;
    try {
      await assert.rejects(() => completeJson({ system: "JSON", user: "test", schemaName: "demo", task: "package" }));
      assert.equal(calls, 1, "billed failure leaves too little for fallback");
      assert.ok((await readLlmSpendSnapshot()).spentInr > 0.29);
    } finally { globalThis.fetch = originalFetch; }
  });
});

test("OpenRouter usage.cost is settled when the route goes through OpenRouter", async () => {
  await withLlmTestEnv(
    { TEAL_LLM_BUDGET_INR: "400", TEAL_LLM_BASE_URL: "https://openrouter.ai/api/v1" },
    async () => {
      await resetLlmSpendLedger();
      const originalFetch = globalThis.fetch;
      let sent: Record<string, unknown> = {};
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.0123 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;
      try {
        const result = await completeJson<{ ok: boolean }>({
          system: "Return JSON",
          user: "Topic: test",
          schemaName: "demo",
          task: "ask_classify",
        });
        assert.equal(result.ok, true);
        assert.deepEqual(sent.provider, { data_collection: "deny", zdr: true });
        const ledger = await ledgerEntries();
        assert.equal(ledger.entries[0]?.status, "ok");
        assert.equal(ledger.entries[0]?.actualMicros, usdToMicros(0.0123));
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );
});

test("direct DeepSeek ignores usage.cost and keeps token usd", async () => {
  await withLlmTestEnv({ TEAL_LLM_BUDGET_INR: "400" }, async () => {
    await resetLlmSpendLedger();
    const originalFetch = globalThis.fetch;
    let sent: Record<string, unknown> = {};
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.0123 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    try {
      await completeJson({ system: "Return JSON", user: "Topic: test", schemaName: "demo", task: "ask_classify" });
      assert.equal(sent.provider, undefined);
      const ledger = await ledgerEntries();
      assert.notEqual(ledger.entries[0]?.actualMicros, usdToMicros(0.0123));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

for (const body of ["not-json", "null", '{"choices":[{"message":{"content":17}}]}']) {
  test(`malformed response is settled before fallback: ${body}`, async () => {
    await withLlmTestEnv({ TEAL_LLM_BUDGET_INR: "400", OPENAI_API_KEY: "sk-openai" }, async () => {
      await resetLlmSpendLedger();
      const originalFetch = globalThis.fetch;
      let calls = 0;
      globalThis.fetch = (async () => ++calls === 1 ? new Response(body) : Response.json({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })) as typeof fetch;
      try {
        assert.deepEqual(await completeJson({ system: "JSON", user: "test", schemaName: "demo", task: "package" }), { ok: true });
        const snapshot = await readLlmSpendSnapshot();
        assert.ok(snapshot.spentInr > 0.29, "unknown billed response is conservatively charged");
        assert.ok(Math.abs(snapshot.remainingInr + snapshot.spentInr - 400) < 0.0001, "no leaked reservation");
        const ledger = await ledgerEntries();
        assert.equal(ledger.entries.length, 2);
      } finally { globalThis.fetch = originalFetch; }
    });
  });
}

test("a rejected answer goes back to the same model once with the reason, then the repair is used", async () => {
  await withLlmTestEnv({ TEAL_LLM_BUDGET_INR: "400" }, async () => {
    await resetLlmSpendLedger();
    const originalFetch = globalThis.fetch;
    const bodies: string[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ""));
      const answer = bodies.length === 1 ? { items: [1, 2] } : { items: [1, 2, 3] };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
        { status: 200 },
      );
    }) as typeof fetch;
    try {
      const value = await completeJson<{ items: number[] }>({
        system: "Return JSON",
        user: "Three items please",
        schemaName: "demo",
        task: "ask_classify",
        tier: "instant",
        accept: (raw) => (raw as { items?: unknown[] }).items?.length === 3,
        explain: () => "- items: must have exactly 3 items",
      });
      assert.deepEqual(value.items, [1, 2, 3]);
      assert.equal(bodies.length, 2);
      assert.match(bodies[1]!, /YOUR PREVIOUS ANSWER was rejected/);
      assert.match(bodies[1]!, /must have exactly 3 items/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("an answer rejected twice on a route does not loop: the call fails instead of returning it", async () => {
  await withLlmTestEnv({ TEAL_LLM_BUDGET_INR: "400" }, async () => {
    await resetLlmSpendLedger();
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: "{\"items\":[]}" } }] }), { status: 200 });
    }) as typeof fetch;
    try {
      await assert.rejects(() =>
        completeJson({
          system: "Return JSON",
          user: "x",
          schemaName: "demo",
          task: "ask_classify",
          tier: "instant",
          accept: () => false,
          explain: () => "never right",
        }),
      );
      // Each route in the chain: the answer plus one repair, never more.
      assert.ok(calls >= 2 && calls % 2 === 0, `calls=${calls}`);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
