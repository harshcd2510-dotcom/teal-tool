import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { poolOptions } from "./options.ts";
import * as schema from "./schema.ts";

type Db = ReturnType<typeof drizzle<typeof schema>>;

// Cached on globalThis so dev hot reloads reuse one pool instead of leaking
// a new pool per reload (which exhausts Postgres slots). Size and TLS: ./options.ts.
const cache = globalThis as typeof globalThis & {
  __tealDbClient?: ReturnType<typeof postgres> | null;
  __tealDb?: Db | null;
};

export function getDb(): Db {
  if (cache.__tealDb) return cache.__tealDb;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is required");
  }
  cache.__tealDbClient = postgres(url, poolOptions());
  cache.__tealDb = drizzle(cache.__tealDbClient, { schema });
  return cache.__tealDb;
}

export async function closeDb() {
  if (cache.__tealDbClient) {
    await cache.__tealDbClient.end({ timeout: 5 });
    cache.__tealDbClient = null;
    cache.__tealDb = null;
  }
}

export const endDb = closeDb;

export { schema };
