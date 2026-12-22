"use server";

import { auth } from "@/auth";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { usageView } from "@/lib/metering/usage-view";
import { localMode } from "@/lib/local-mode";

export type NavAccount = {
  name: string | null;
  email: string | null;
  image: string | null;
  plan: string | null;
  creditsLeft: number | null;
  /** Local mode: no sign-in, no plans, no log out. */
  local: boolean;
};

const PLAN_LABEL: Record<string, string> = { starter: "Starter", pro: "Pro", premium: "Premium" };

/** Who is signed in, for the sidebar account menu. Null when signed out. */
export async function navAccountAction(): Promise<NavAccount | null> {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) return null;
  let plan: string | null = null;
  let creditsLeft: number | null = null;
  if (process.env.DATABASE_URL) {
    try {
      const usage = await usageView(user.id);
      plan = localMode() ? null : (PLAN_LABEL[usage.plan] ?? null);
      creditsLeft = usage.credits.left + usage.credits.bought;
    } catch (error) {
      console.error("Could not read usage for the account menu", safeErrorDetail(error));
    }
  }
  return { name: user.name ?? null, email: user.email ?? null, image: user.image ?? null, plan, creditsLeft, local: localMode() };
}
