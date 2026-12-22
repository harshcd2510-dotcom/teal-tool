import assert from "node:assert/strict";
import test from "node:test";

const R2_KEYS = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"] as const;

function saveR2Env() {
  return Object.fromEntries(R2_KEYS.map((key) => [key, process.env[key]]));
}

function restoreR2Env(saved: Record<string, string | undefined>) {
  for (const key of R2_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}

function clearR2Env() {
  for (const key of R2_KEYS) delete process.env[key];
}

test("r2Configured is false when any R2 env var is missing", async () => {
  const saved = saveR2Env();
  try {
    clearR2Env();
    const { r2Configured } = await import("./r2.ts");
    assert.equal(r2Configured(), false);

    process.env.R2_ACCOUNT_ID = "acc";
    process.env.R2_ACCESS_KEY_ID = "key";
    process.env.R2_SECRET_ACCESS_KEY = "secret";
    process.env.R2_BUCKET = "bucket";
    assert.equal(r2Configured(), true);
  } finally {
    restoreR2Env(saved);
  }
});

test("r2SetupMessage tells the developer how to configure uploads", async () => {
  const { r2SetupMessage } = await import("./r2.ts");
  const message = r2SetupMessage();
  assert.match(message, /Cloudflare R2/);
  assert.match(message, /R2_ACCOUNT_ID/);
  assert.match(message, /R2_BUCKET/);
});

test("putObject rejects with setup message when R2 is not configured", async () => {
  const saved = saveR2Env();
  try {
    clearR2Env();
    const { putObject, r2SetupMessage } = await import("./r2.ts");
    await assert.rejects(
      () => putObject("identity/user-1/ref.png", Buffer.from("x"), "image/png"),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, r2SetupMessage());
        return true;
      },
    );
  } finally {
    restoreR2Env(saved);
  }
});

test("presignGet rejects with setup message when R2 is not configured", async () => {
  const saved = saveR2Env();
  try {
    clearR2Env();
    const { presignGet, r2SetupMessage } = await import("./r2.ts");
    await assert.rejects(
      () => presignGet("thumbs/video-1/a.png"),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, r2SetupMessage());
        return true;
      },
    );
  } finally {
    restoreR2Env(saved);
  }
});
