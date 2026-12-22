"use client";
import { useTheme, type Theme } from "@/components/theme-provider";
export function ThemeSelector() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="segmented-pills" role="group" aria-label="Theme">
      {(["light", "dark", "system"] as Theme[]).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={theme === option}
          onClick={() => setTheme(option)}
          className="capitalize"
        >
          {option}
        </button>
      ))}
    </div>
  );
}
