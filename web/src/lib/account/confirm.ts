/** Typed confirmation for Delete account. Pure, so the Settings form and the server share it. */
export const DELETE_CONFIRM_PHRASE = "delete my account";

export function confirmMatches(input: unknown): boolean {
  return typeof input === "string" && input.trim().toLowerCase() === DELETE_CONFIRM_PHRASE;
}
