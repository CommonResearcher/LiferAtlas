import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Lang = "ko" | "en";

const LANG_STORAGE_KEY = "lifer-atlas-lang-v1";

function detectInitialLang(): Lang {
  if (typeof window === "undefined") return "ko";
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === "ko" || saved === "en") return saved;
  } catch {}
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz === "Asia/Seoul") return "ko";
  } catch {}
  try {
    const primary = navigator.languages?.[0] || navigator.language || "";
    if (/^ko\b/i.test(primary)) return "ko";
  } catch {}
  return "en";
}

type LangContextValue = {
  lang: Lang;
  isKo: boolean;
  setLang: (next: Lang) => void;
  L: (ko: string, en: string) => string;
};

const LangContext = createContext<LangContextValue>({
  lang: "ko",
  isKo: true,
  setLang: () => {},
  L: ko => ko,
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detectInitialLang);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {}
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title =
      lang === "ko"
        ? "LiferAtlas — eBird 종추 지도 & 라이프 리스트"
        : "LiferAtlas — eBird Life List Map & Poster";
  }, [lang]);

  const value = useMemo<LangContextValue>(
    () => ({
      lang,
      isKo: lang === "ko",
      setLang,
      L: (ko: string, en: string) => (lang === "ko" ? ko : en),
    }),
    [lang, setLang],
  );

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang() {
  return useContext(LangContext);
}
