import { AsyncLocalStorage } from "node:async_hooks";

type Meter = { userId: string };
const storage = new AsyncLocalStorage<Meter>();

/** Runs creator work so every model/image call inside it is metered to `userId`. */
export function runMetered<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return storage.run({ userId }, fn);
}

/** The creator paying for the current call, or null for background/system work. */
export function currentMeterUserId(): string | null {
  return storage.getStore()?.userId ?? null;
}

/** Runs `fn` with no creator, so its spend is system spend (Best mode is paid by credits, not the pool). */
export function runUnmetered<T>(fn: () => T): T {
  return storage.exit(fn);
}
