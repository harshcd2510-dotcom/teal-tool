/**
 * Guard: web/drizzle/*.sql must build exactly the schema in src/lib/db/schema.ts.
 *
 * Creates two scratch databases on the same Postgres server, builds one with `npm run db:migrate`
 * (the canonical path) and one with `drizzle-kit push` from schema.ts, compares tables, columns,
 * enums, indexes and constraints, then drops both. Never touches the DATABASE_URL database itself.
 *
 *   npm run db:check
 *   npm run db:check -- --against "$DATABASE_URL"   read-only: compare an existing database (e.g. after
 *                                                  applying migrations) to schema.ts instead
 *
 * Needs a role that may CREATE DATABASE. The app role usually cannot; set MIGCHECK_ADMIN_URL, e.g.
 *   MIGCHECK_ADMIN_URL=postgres://$(whoami)@127.0.0.1:5432/postgres npm run db:check
 */
import { config } from "dotenv";
import { spawnSync } from "node:child_process";
import postgres from "postgres";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

type Snapshot = Map<string, string>;

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

async function snapshot(url: string): Promise<Snapshot> {
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  const out: Snapshot = new Map();
  try {
    const columns = await sql<
      { table_name: string; column_name: string; type: string; not_null: boolean; default_expr: string | null }[]
    >`
      SELECT c.relname AS table_name, a.attname AS column_name,
             format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
             pg_get_expr(d.adbin, d.adrelid) AS default_expr
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped`;
    for (const row of columns) {
      out.set(
        `column ${row.table_name}.${row.column_name}`,
        `${row.type}${row.not_null ? " NOT NULL" : ""}${row.default_expr ? ` DEFAULT ${row.default_expr}` : ""}`,
      );
    }
    const enums = await sql<{ name: string; labels: string[] }[]>`
      SELECT t.typname AS name, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
      FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public' GROUP BY t.typname`;
    for (const row of enums) out.set(`enum ${row.name}`, row.labels.join(", "));
    const indexes = await sql<{ name: string; def: string }[]>`
      SELECT indexname AS name, indexdef AS def FROM pg_indexes WHERE schemaname = 'public'`;
    for (const row of indexes) out.set(`index ${row.name}`, row.def);
    const constraints = await sql<{ table_name: string; name: string; def: string }[]>`
      SELECT c.relname AS table_name, con.conname AS name, pg_get_constraintdef(con.oid) AS def
      FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'`;
    for (const row of constraints) out.set(`constraint ${row.table_name}.${row.name}`, row.def);
  } finally {
    await sql.end({ timeout: 5 });
  }
  return out;
}

function run(command: string, args: string[], env: Record<string, string>) {
  const result = spawnSync(command, args, { env: { ...process.env, ...env }, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
  }
}

async function main() {
  const base = process.env.MIGCHECK_ADMIN_URL ?? process.env.DATABASE_URL;
  if (!base) throw new Error("Set MIGCHECK_ADMIN_URL or DATABASE_URL");
  const adminUrl = process.env.MIGCHECK_ADMIN_URL ?? withDatabase(base, "postgres");
  const againstIdx = process.argv.indexOf("--against");
  const against = againstIdx >= 0 ? process.argv[againstIdx + 1] : undefined;
  if (againstIdx >= 0 && !against) throw new Error("--against needs a database URL");
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const migrated = `teal_migcheck_${suffix}_mig`;
  const pushed = `teal_migcheck_${suffix}_push`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  try {
    await admin.unsafe(`CREATE DATABASE ${pushed}`);
    if (!against) {
      await admin.unsafe(`CREATE DATABASE ${migrated}`);
      run(process.execPath, ["--experimental-strip-types", "scripts/db-migrate.ts"], {
        DATABASE_URL: withDatabase(adminUrl, migrated),
      });
    }
    run("npx", ["drizzle-kit", "push", "--force"], { DATABASE_URL: withDatabase(adminUrl, pushed) });

    const fromMigrations = await snapshot(against ?? withDatabase(adminUrl, migrated));
    const fromSchema = await snapshot(withDatabase(adminUrl, pushed));
    const drift: string[] = [];
    const label = against ? "database" : "migrations";
    for (const [key, want] of fromSchema) {
      const got = fromMigrations.get(key);
      if (got === undefined) drift.push(`missing in ${label}: ${key} = ${want}`);
      else if (got !== want) drift.push(`differs: ${key}\n    schema.ts:  ${want}\n    ${label}: ${got}`);
    }
    for (const [key, got] of fromMigrations) {
      if (!fromSchema.has(key)) drift.push(`only in ${label}: ${key} = ${got}`);
    }
    if (drift.length > 0) {
      console.error(`Schema drift (${drift.length}):\n${drift.map((line) => `  - ${line}`).join("\n")}`);
      console.error("Add an idempotent migration in web/drizzle/ (see AGENTS.md) and run again.");
      process.exitCode = 1;
    } else {
      console.log(`No drift: ${label} match schema.ts (${fromSchema.size} objects compared).`);
    }
  } finally {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${migrated} WITH (FORCE)`);
    await admin.unsafe(`DROP DATABASE IF EXISTS ${pushed} WITH (FORCE)`);
    await admin.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
