"use server";

import { auth, signOut } from "@/auth";
import { DELETE_CONFIRM_PHRASE, confirmMatches, deleteAccount } from "@/lib/account/delete";
import { safeErrorDetail } from "@/lib/log/safe-error";

export type DeleteAccountState = { error?: string } | null;

/** Settings → Delete account. Typed confirmation, then delete everything, revoke Google, sign out. */
export async function deleteAccountAction(_prev: DeleteAccountState, formData: FormData): Promise<DeleteAccountState> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { error: "Sign in first." };
  if (!confirmMatches(formData.get("confirm"))) return { error: `Type “${DELETE_CONFIRM_PHRASE}” to confirm.` };
  try {
    await deleteAccount(userId);
  } catch (error) {
    console.error("Delete account failed", safeErrorDetail(error));
    return { error: "Couldn’t delete your account. Try again, or email us." };
  }
  // Outside the try: signOut redirects by throwing.
  await signOut({ redirectTo: "/?desk=deleted" });
  return null;
}
