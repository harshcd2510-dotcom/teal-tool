"use client";
import {
  createContext,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
export type Theme = "system" | "light" | "dark";
interface ThemeContextType {
  theme: Theme;
  resolvedTheme: "light" | "dark";
  setTheme: (theme: Theme) => void;
}
const ThemeContext = createContext<ThemeContextType>({
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => {},
});
let volatileTheme: Theme | null = null;
function readTheme(): Theme {
  try {
    const stored = localStorage.getItem("teal-theme");
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return volatileTheme ?? "system";
  }
}
function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener("teal-theme-change", listener);
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  query.addEventListener("change", listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener("teal-theme-change", listener);
    query.removeEventListener("change", listener);
  };
}
function readResolved(): "light" | "dark" {
  const theme = readTheme();
  return theme === "system"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light"
    : theme;
}
function setTheme(theme: Theme) {
  volatileTheme = theme;
  try {
    localStorage.setItem("teal-theme", theme);
  } catch {
    /* Retain preference for this session. */
  }
  window.dispatchEvent(new Event("teal-theme-change"));
}
export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useSyncExternalStore(
    subscribe,
    readTheme,
    () => "system" as Theme,
  );
  const resolvedTheme = useSyncExternalStore(
    subscribe,
    readResolved,
    () => "light" as const,
  );
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.classList.toggle("light", resolvedTheme === "light");
  }, [resolvedTheme]);
  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}
export function useTheme() {
  return useContext(ThemeContext);
}
