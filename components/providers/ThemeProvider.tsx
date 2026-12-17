"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";

// Same names as the phone app (SPEC §5).
export const THEMES = ["Michael", "Alyesha", "Red", "Maroon", "Forest", "Sand"] as const;
export type ThemeName = (typeof THEMES)[number];
export const THEME_SWATCHES: Record<ThemeName, string[]> = {
  Michael: ["#F72585", "#112240", "#011627"],
  Alyesha: ["#A0B8D9", "#7F9CC7", "#2B4468"],
  Red: ["#BA181B", "#202020", "#111111"],
  Maroon: ["#EB95A1", "#43151F", "#2B0C14"],
  Forest: ["#E9B949", "#24493A", "#0C1F17"],
  Sand: ["#E2D3B9", "#C9B188", "#8A3F20"],
};

const KEY = "themeName"; // same key name the Flutter app uses in SharedPreferences
const OLD_KEY = "selectedTheme";
export const DEFAULT_THEME: ThemeName = "Michael";
/** Earlier theme names, kept so saved choices carry over. */
const RENAMED: Record<string, ThemeName> = { Default: "Alyesha", Michael: "Red", Blue: "Michael" };

function readSaved(): ThemeName | null {
  const now = localStorage.getItem(KEY);
  if (now && (THEMES as readonly string[]).includes(now)) return now as ThemeName;
  // Saved under the old key, with the old names.
  const old = localStorage.getItem(OLD_KEY);
  if (!old) return null;
  const name = RENAMED[old] ?? old;
  return (THEMES as readonly string[]).includes(name) ? (name as ThemeName) : null;
}

interface ThemeCtx {
  theme: ThemeName;
  setTheme: (t: ThemeName) => void;
}
const Ctx = createContext<ThemeCtx>({ theme: DEFAULT_THEME, setTheme: () => {} });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeName>(DEFAULT_THEME);

  useEffect(() => {
    const saved = readSaved();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read persisted choice after hydration
    if (saved) setThemeState(saved);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const setTheme = useCallback((t: ThemeName) => {
    setThemeState(t);
    localStorage.setItem(KEY, t);
  }, []);

  return <Ctx.Provider value={{ theme, setTheme }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);

/** Inline script that applies the saved theme before first paint (no flash). */
export const themeBootScript = `try{var ok=${JSON.stringify(Object.fromEntries(THEMES.map((t) => [t, 1])))};var t=localStorage.getItem("${KEY}");if(!ok[t]){var o=localStorage.getItem("${OLD_KEY}");t={Default:"Alyesha",Michael:"Red",Blue:"Michael"}[o]||o;}if(ok[t])document.documentElement.dataset.theme=t;}catch(e){}`;
