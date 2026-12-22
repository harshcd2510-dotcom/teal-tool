import assert from "node:assert/strict";
import test, { after } from "node:test";
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "@/lib/db";

after(closeDb);

test("metering tables and user.plan exist", async () => {
  const rows = await getDb().execute<{ table_name: string; column_name: string }>(sql`
    select table_name, column_name from information_schema.columns
    where (table_name in ('ai_spend_events','ai_spend_resets','credit_periods','credit_holds'))
       or (table_name = 'user' and column_name = 'plan')`);
  const tables = new Set([...rows].map((r) => r.table_name));
  for (const t of ["ai_spend_events", "ai_spend_resets", "credit_periods", "credit_holds", "user"]) {
    assert.ok(tables.has(t), t);
  }
});
