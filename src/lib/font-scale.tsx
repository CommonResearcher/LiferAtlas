import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { loadNumberPref, savePref } from "./prefs";

export const FONT_SCALE_MIN = 80;
export const FONT_SCALE_MAX = 120;
export const FONT_SCALE_STEP = 10;
export const FONT_SCALE_DEFAULT = 100;
export const FONT_SCALE_STOPS = [80, 90, 100, 110, 120] as const;

const FONT_SCALE_CSS_BASE = 80;
const FONT_SCALE_PREF_KEY = "ui.fontScale";

export function normalizeFontScale(value: number): number {
  if (!Number.isFinite(value)) return FONT_SCALE_DEFAULT;
  const clamped = Math.max(FONT_SCALE_MIN, Math.min(FONT_SCALE_MAX, value));
  return Math.round((clamped - FONT_SCALE_MIN) / FONT_SCALE_STEP) * FONT_SCALE_STEP + FONT_SCALE_MIN;
}

export function applyFontScale(scale: number): void {
  if (typeof document === "undefined") return;
  const normalized = normalizeFontScale(scale);
  const rootPercent = (normalized / FONT_SCALE_CSS_BASE) * 100;
  document.documentElement.style.fontSize = normalized === FONT_SCALE_CSS_BASE ? "" : `${rootPercent}%`;
}

function loadInitialFontScale(): number {
  const initial = normalizeFontScale(
    loadNumberPref(FONT_SCALE_PREF_KEY, FONT_SCALE_DEFAULT, FONT_SCALE_MIN, FONT_SCALE_MAX),
  );
  applyFontScale(initial);
  return initial;
}

type FontScaleContextValue = {
  fontScale: number;
  setFontScale: (next: number) => void;
};

const FontScaleContext = createContext<FontScaleContextValue>({
  fontScale: FONT_SCALE_DEFAULT,
  setFontScale: () => {},
});

export function FontScaleProvider({ children }: { children: ReactNode }) {
  const [fontScale, setFontScaleState] = useState<number>(loadInitialFontScale);

  const setFontScale = useCallback((next: number) => {
    const normalized = normalizeFontScale(next);
    setFontScaleState(normalized);
    savePref(FONT_SCALE_PREF_KEY, normalized);
    applyFontScale(normalized);
  }, []);

  useEffect(() => {
    applyFontScale(fontScale);
  }, [fontScale]);

  const value = useMemo<FontScaleContextValue>(
    () => ({ fontScale, setFontScale }),
    [fontScale, setFontScale],
  );

  return <FontScaleContext.Provider value={value}>{children}</FontScaleContext.Provider>;
}

export function useFontScale() {
  return useContext(FontScaleContext);
}
