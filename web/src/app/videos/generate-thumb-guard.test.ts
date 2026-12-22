import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let generatePackageThumb: (
  prev: { error?: string } | null,
  formData: FormData,
) => Promise<{ error?: string }>;
let renderCalls = 0;
let generatingAtDuringRender: unknown;
let renderImpl: () => Promise<{
  status: "ready" | "deferred";
  renderer: "grok-imagine-2";
  r2Key: string;
  model: "grok";
  tier: "standard";
  creditsCharged: number;
  reason?: string;
}>;

function installNextMocks() {
  mock.module("next/cache", {
    namedExports: {
      revalidatePath: () => {},
    },
  });
  mock.module("next/navigation", {
    namedExports: {
      redirect: (url: string) => {
        throw Object.assign(new Error(`redirect:${url}`), { digest: `NEXT_REDIRECT;${url}` });
      },
    },
  });
}

function form(entries: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

function readyResult() {
  return {
    status: "ready" as const,
    renderer: "grok-imagine-2" as const,
    r2Key: `thumbs/${fixtures.videoA.id}/${fixtures.packageA.id}.png`,
    model: "grok" as const,
    tier: "standard" as const,
    creditsCharged: 0,
  };
}

async function packageSpec(): Promise<Record<string, unknown>> {
  const [row] = await getDb()
    .select({ thumbSpecJson: schema.packages.thumbSpecJson })
    .from(schema.packages)
    .where(eq(schema.packages.id, fixtures.packageA.id))
    .limit(1);
  const value = row?.thumbSpecJson;
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

async function setSpec(spec: Record<string, unknown>) {
  await getDb()
    .update(schema.packages)
    .set({ thumbSpecJson: spec, thumbR2Key: null })
    .where(eq(schema.packages.id, fixtures.packageA.id));
}

before(async () => {
  process.env.TEAL_DEFAULT_PLAN = "pro";
  ({ fixtures, cleanup } = await seedTestFixtures());
  installNextMocks();

  mock.module("@/auth", {
    namedExports: {
      auth: async () => {
        const { getMockSessionUser } = await import("@/test/mock-auth-state.ts");
        const user = getMockSessionUser();
        return user ? { user } : null;
      },
    },
  });

  mock.module("@/lib/renderers/image", {
    namedExports: {
      imageGenerationEnabled: () => true,
      imageGenerationDisabledReason: () => "Image generation is not enabled.",
      imageGenerationBlockedMessage: (result: { status: string; reason?: string }) =>
        result.status === "ready" ? null : (result.reason ?? "blocked"),
      renderThumbnail: async () => {
        renderCalls += 1;
        generatingAtDuringRender = (await packageSpec()).generatingAt;
        return renderImpl();
      },
    },
  });

  const actions = await import("@/app/videos/actions");
  generatePackageThumb = actions.generatePackageThumb;
});

beforeEach(async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  renderCalls = 0;
  generatingAtDuringRender = undefined;
  renderImpl = async () => readyResult();
  await setSpec({ promise: "guard-test" });
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("claim succeeds: render runs once and generatingAt is set during the call", async () => {
  const result = await generatePackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.deepEqual(result, {});
  assert.equal(renderCalls, 1);
  assert.equal(typeof generatingAtDuringRender, "string");
  assert.ok(generatingAtDuringRender);
  assert.equal((await packageSpec()).generatingAt, undefined);
});

test("fresh generatingAt: second Generate does not render and returns a friendly error", async () => {
  await setSpec({ promise: "guard-test", generatingAt: new Date().toISOString() });
  const result = await generatePackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.equal(result.error, "This thumbnail is already generating.");
  assert.equal(renderCalls, 0);
  assert.equal(typeof (await packageSpec()).generatingAt, "string");
});

test("stale generatingAt older than 5 minutes: claim succeeds and render runs", async () => {
  await setSpec({
    promise: "guard-test",
    generatingAt: new Date(Date.now() - 6 * 60 * 1000).toISOString(),
  });
  const result = await generatePackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.deepEqual(result, {});
  assert.equal(renderCalls, 1);
  assert.equal(typeof generatingAtDuringRender, "string");
  assert.equal((await packageSpec()).generatingAt, undefined);
});

test("render throw: generatingAt is cleared", async () => {
  renderImpl = async () => {
    throw new Error("provider down");
  };
  await assert.rejects(
    () => generatePackageThumb(null, form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id })),
    /provider down/,
  );
  assert.equal(renderCalls, 1);
  assert.equal(typeof generatingAtDuringRender, "string");
  assert.equal((await packageSpec()).generatingAt, undefined);
});
