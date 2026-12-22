export const BROLL_INCLUDED_GENS = Number(process.env.BROLL_INCLUDED_GENS ?? 6);
export const BROLL_EXTRA_PACK_SIZE = Number(process.env.BROLL_EXTRA_PACK_SIZE ?? 20);

export function currentPeriod(now = new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}
