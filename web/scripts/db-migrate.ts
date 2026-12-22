/**
 * Applies web/drizzle/*.sql to DATABASE_URL. Migrations are the source of truth for the schema;
 * `drizzle-kit push` is not used on real databases.
 *
 *   npm run db:migrate      apply pending migrations
 */
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

const MIGRATIONS_FOLDER = join(process.cwd(), "drizzle");

function journalTags(): string[] {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, "meta/_journal.json"), "utf8")) as {
    entries: Array<{ tag: string }>;
  };
  return journal.entries.map((entry) => entry.tag);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required (copy .env.example to .env.local)");

  const client = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
    const [{ total }] = await client<{ total: number }[]>`SELECT count(*)::int AS total FROM drizzle.__drizzle_migrations`;
    console.log(`Migrations applied: ${total} of ${journalTags().length}.`);
  } finally {
    await client.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
