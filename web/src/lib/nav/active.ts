export type NavItem =
  | "home"
  | "work"
  | "analytics"
  | "identity"
  | "library"
  | "tools"
  | "teleprompter"
  | "settings"
  | "account";

/** Rescue is contextual — never a global sidebar destination, never a fake My Work active state. */
export function isRescuePath(pathname: string): boolean {
  const path = pathname.split("?")[0] ?? "";
  return path === "/rescue" || path.startsWith("/rescue/");
}

export function navItemIsActive(
  itemId: NavItem,
  input: { current?: NavItem | null; pathname: string },
): boolean {
  const path = input.pathname.split("?")[0] ?? "";
  if (isRescuePath(path)) return false;
  if (input.current) return itemId === input.current;
  if (itemId === "home") return path === "/";
  // My Work holds Videos, so a Video workspace keeps it highlighted.
  if (itemId === "work") return path === "/work" || path === "/videos" || path.startsWith("/videos/");
  return path === `/${itemId}` || path.startsWith(`/${itemId}/`);
}
