/**
 * postgres-js pool options from env. Pure, so it is unit-tested without a database.
 *
 * DATABASE_POOL_MAX  connections per server process (default 10; use 1–3 on serverless, where every
 *                    instance opens its own pool, and point DATABASE_URL at the provider's pooler).
 * DATABASE_SSL       disable | require | verify-full (default: off for localhost, `require` otherwise;
 *                    an `sslmode=` in DATABASE_URL wins). Private networks without TLS: `disable`.
 *                    `require` encrypts but doesn't check the certificate.
 * DATABASE_SSL_CA    the provider's CA certificate (PEM; `\n` escapes allowed). When set, the server
 *                    certificate is verified against it (Supabase: Database settings → SSL certificate).
 *                    Production should set it.
 * DATABASE_STATEMENT_TIMEOUT_MS  abort a statement after this many ms. Off unless set.
 * DATABASE_IDLE_TX_TIMEOUT_MS    abort a transaction left idle after this many ms. Off unless set.
 *                    Both are sent as connection startup parameters, which transaction-mode poolers
 *                    (PgBouncer, possibly Supavisor) may reject. Behind a pooler, set them on the
 *                    database role instead (deploy runbook). `0`, `off` or an invalid value = off.
 */

type Env = Record<string, string | undefined>;
export type SslMode = false | "require" | "verify-full" | { ca: string; rejectUnauthorized: true } | undefined;

const DEFAULT_POOL_MAX = 10;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", ""]);

function sslFor(env: Env): SslMode {
  const url = env.DATABASE_URL ?? "";
  const explicit = env.DATABASE_SSL?.trim().toLowerCase();
  if (explicit === "disable" || explicit === "false" || explicit === "0") return false;
  const ca = env.DATABASE_SSL_CA?.trim().replaceAll("\\n", "\n");
  if (ca) return { ca, rejectUnauthorized: true };
  if (explicit === "require" || explicit === "verify-full") return explicit;
  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {
    parsed = null;
  }
  if (parsed?.searchParams.has("sslmode")) return undefined; // postgres-js reads it from the URL
  return parsed && !LOCAL_HOSTS.has(parsed.hostname) ? "require" : false;
}

function poolMax(env: Env): number {
  const parsed = Number(env.DATABASE_POOL_MAX?.trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_POOL_MAX;
}

/** A positive whole number of ms, or undefined (off). */
function timeoutMs(raw: string | undefined): number | undefined {
  const parsed = Number(raw?.trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function connectionParams(env: Env): Record<string, number> {
  const params: Record<string, number> = {};
  const statement = timeoutMs(env.DATABASE_STATEMENT_TIMEOUT_MS);
  const idleTx = timeoutMs(env.DATABASE_IDLE_TX_TIMEOUT_MS);
  if (statement) params.statement_timeout = statement;
  if (idleTx) params.idle_in_transaction_session_timeout = idleTx;
  return params;
}

export function poolOptions(env: Env = process.env) {
  return {
    max: poolMax(env),
    ssl: sslFor(env),
    // Transaction-mode poolers (Neon, Supabase, PgBouncer) cannot keep prepared statements.
    prepare: false,
    idle_timeout: 30,
    connect_timeout: 10,
    // postgres-js `connection` = PostgreSQL startup parameters; empty unless a timeout is set.
    connection: connectionParams(env),
  };
}
