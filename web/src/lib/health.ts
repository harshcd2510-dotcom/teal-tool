/** Liveness + database readiness for load balancers and uptime checks. No secrets, no error detail. */

export type Health = { status: 200 | 503; body: { ok: boolean; db: "ok" | "down"; at: string } };

export async function checkHealth(ping: () => Promise<unknown>, timeoutMs = 3000): Promise<Health> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
  });
  let db: "ok" | "down" = "ok";
  try {
    await Promise.race([ping(), timeout]);
  } catch {
    db = "down";
  } finally {
    clearTimeout(timer);
  }
  const ok = db === "ok";
  return { status: ok ? 200 : 503, body: { ok, db, at: new Date().toISOString() } };
}
