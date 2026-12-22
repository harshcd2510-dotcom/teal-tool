import assert from "node:assert/strict";
import { mock } from "node:test";
import test, { after, before, beforeEach } from "node:test";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { saveR2Env, setMinimalR2Env, restoreR2Env } from "@/test/r2-env.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let savedR2Env: Record<string, string | undefined>;
let generateBrollMoment: (
  prev: { error?: string } | null,
  formData: FormData,
) => Promise<{ error?: string }>;
let generatePackageThumb: (
  prev: { error?: string } | null,
  formData: FormData,
) => Promise<{ error?: string }>;
let uploadPackageThumb: (
  prev: { error?: string } | null,
  formData: FormData,
) => Promise<{ error?: string }>;
let removePackageThumb: (
  prev: { error?: string } | null,
  formData: FormData,
) => Promise<{ error?: string }>;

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

  const actions = await import("@/app/videos/actions");
  generateBrollMoment = actions.generateBrollMoment;
  generatePackageThumb = actions.generatePackageThumb;
  uploadPackageThumb = actions.uploadPackageThumb;
  removePackageThumb = actions.removePackageThumb;
});

beforeEach(() => {
  setMockSessionUser(null);
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
  restoreR2Env(savedR2Env);
});

test("generateBrollMoment returns error when ids are missing", async () => {
  const result = await generateBrollMoment(null, form({}));
  assert.equal(result.error, "Missing clip.");
});

test("generateBrollMoment returns error without session", async () => {
  const result = await generateBrollMoment(
    null,
    form({ videoId: fixtures.videoA.id, momentId: fixtures.brollGenerate.id }),
  );
  assert.equal(result.error, "Sign in first.");
});

test("generateBrollMoment returns error for non-owner", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const result = await generateBrollMoment(
    null,
    form({ videoId: fixtures.videoA.id, momentId: fixtures.brollGenerate.id }),
  );
  assert.equal(result.error, "Video not found.");
});

test("generateBrollMoment returns error for filmed moment", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await generateBrollMoment(
    null,
    form({ videoId: fixtures.videoA.id, momentId: fixtures.brollFilm.id }),
  );
  assert.match(result.error ?? "", /filmed/i);
});

test("generateBrollMoment returns error when clip generation is deferred", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await generateBrollMoment(
    null,
    form({ videoId: fixtures.videoA.id, momentId: fixtures.brollGenerate.id }),
  );
  assert.match(result.error ?? "", /not enabled/i);
});

test("generatePackageThumb returns error without session", async () => {
  const result = await generatePackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.equal(result.error, "Sign in first.");
});

test("generatePackageThumb returns error for non-owner", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const result = await generatePackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.equal(result.error, "Video not found.");
});

test("generatePackageThumb returns error when image generation is disabled", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await generatePackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.match(result.error ?? "", /not enabled|Image generation/i);
});

test("uploadPackageThumb returns error for non-owner", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const result = await uploadPackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.equal(result.error, "Video not found.");
});

test("uploadPackageThumb returns error when R2 is not configured", async () => {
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
    const result = await uploadPackageThumb(
      null,
      form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
    );
    assert.match(result.error ?? "", /Cloudflare R2|R2_ACCOUNT_ID/);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("uploadPackageThumb returns error when file is missing", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await uploadPackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.match(result.error ?? "", /Choose a JPEG|PNG|WebP/i);
});

test("removePackageThumb returns error for non-owner", async () => {
  setMockSessionUser({ id: fixtures.userB.id });
  const result = await removePackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.equal(result.error, "Video not found.");
});

test("removePackageThumb returns error without session", async () => {
  const result = await removePackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.equal(result.error, "Sign in first.");
});

test("removePackageThumb no-ops when package has no thumb", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const result = await removePackageThumb(
    null,
    form({ videoId: fixtures.videoA.id, packageId: fixtures.packageA.id }),
  );
  assert.deepEqual(result, {});
});
