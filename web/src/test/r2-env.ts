const R2_KEYS = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"] as const;

export function saveR2Env() {
  return Object.fromEntries(R2_KEYS.map((key) => [key, process.env[key]]));
}

export function restoreR2Env(saved: Record<string, string | undefined>) {
  for (const key of R2_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}

export function setMinimalR2Env() {
  process.env.R2_ACCOUNT_ID = "test-account";
  process.env.R2_ACCESS_KEY_ID = "test-key";
  process.env.R2_SECRET_ACCESS_KEY = "test-secret";
  process.env.R2_BUCKET = "test-bucket";
}

export function withMinimalR2Env<T>(fn: () => T): T {
  const saved = saveR2Env();
  setMinimalR2Env();
  try {
    return fn();
  } finally {
    restoreR2Env(saved);
  }
}
