import { NextResponse } from "next/server";
import { BILLING_URL, NO_PLAN_MESSAGE } from "./errors.ts";

/** API routes: a creator without a plan gets 402 with where to choose one. */
export function noPlanResponse(): NextResponse<{ error: string }> {
  return NextResponse.json({ error: NO_PLAN_MESSAGE, billingUrl: BILLING_URL }, { status: 402 });
}
