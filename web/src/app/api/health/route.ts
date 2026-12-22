import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { checkHealth } from "@/lib/health";

export async function GET() {
  const { status, body } = await checkHealth(() => getDb().execute(sql`select 1`));
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
