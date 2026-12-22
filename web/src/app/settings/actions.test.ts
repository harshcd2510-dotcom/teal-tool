import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { saveR2Env, setMinimalR2Env, restoreR2Env } from "@/test/r2-env.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let savedR2Env: Record<string, string | undefined>;
let uploadIdentityRef: (formData: FormData) => Promise<{ error?: string }>;
let deleteIdentityRef: (kind: string) => Promise<{ error?: string }>;
let updateProductionDefault: (formData: FormData) => Promise<{ error?: string }>;

function installNextMocks() {
  mock.module("next/cache", {
    namedExports: {
      revalidatePath: () => {},
    },
  });
}

function form(entries: Record<string, string | File>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  savedR2Env = saveR2Env();
  installNextMocks();
  setMinimalR2Env();

  mock.module("@/auth", {
    namedExports: {
      auth: async () => {
        const { getMockSessionUser } = await import("@/test/mock-auth-state.ts");
        const user = getMockSessionUser();
        return user ? { user } : null;
      },
    },
  });

  mock.module("@/lib/llm", {
    namedExports: {
      resetLlmSpendLedger: async () => {},
    },
  });

  const actions = await import("@/app/settings/actions");
  uploadIdentityRef = actions.uploadIdentityRef;
  deleteIdentityRef = actions.deleteIdentityRef;
  updateProductionDefault = actions.updateProductionDefault;
});

beforeEach(() => {
  setMockSessionUser(null);
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
  restoreR2Env(savedR2Env);
});






test("uploadIdentityRef returns error without session", async () => {
  const result = await uploadIdentityRef(form({ kind: "front" }));
  assert.equal(result.error, "Sign in first.");
});

test("uploadIdentityRef returns error for invalid kind", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await uploadIdentityRef(form({ kind: "profile" }));
  assert.equal(result.error, "Choose front, three-quarter, or smile.");
});

test("uploadIdentityRef returns error when R2 is not configured", async () => {
  const saved = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET,
  };
  delete process.env.R2_ACCOUNT_ID;
  delete process.env.R2_ACCESS_KEY_ID;
  delete process.env.R2_SECRET_ACCESS_KEY;
  delete process.env.R2_BUCKET;

  try {
    setMockSessionUser({ id: fixtures.userA.id });
    const result = await uploadIdentityRef(form({ kind: "front" }));
    assert.match(result.error ?? "", /Cloudflare R2|R2_ACCOUNT_ID/);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("deleteIdentityRef returns error for unknown kind", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await deleteIdentityRef("side-profile");
  assert.equal(result.error, "Unknown photo slot.");
});

test("updateProductionDefault works without a channel", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const result = await updateProductionDefault(form({ field: "suggestBroll", value: "false" }));
  assert.equal(result.error, undefined);
  const { getProductionSettings } = await import("@/lib/settings/creator-settings");
  assert.equal((await getProductionSettings(fixtures.userB.id)).suggestBroll, false);
});

test("updateProductionDefault returns error for invalid field", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await updateProductionDefault(form({ field: "autoGenerateBroll", value: "true" }));
  assert.equal(result.error, "That setting cannot be changed.");
});


