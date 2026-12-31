// Resilient localStorage & URL hash navigation preferences helper.

export type NavTab = "list" | "guide" | "stickers" | "map" | "routes" | "timeline";

export type NavState = {
  tab: NavTab;
  country: string;
  year: string;
};

const PREFS_KEY = "lifer-atlas-prefs-v1";

type PrefsBag = Record<string, unknown>;

let cachedBag: PrefsBag | null = null;

function readBag(): PrefsBag {
  if (cachedBag) return cachedBag;
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        cachedBag = parsed as PrefsBag;
        return cachedBag;
      }
    }
  } catch {}
  cachedBag = {};
  return cachedBag;
}

function flushBag(bag: PrefsBag) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(bag));
  } catch {}
}

export function loadPref<T>(key: string, fallback: T, validate?: (v: unknown) => v is T): T {
  const bag = readBag();
  if (!(key in bag)) return fallback;
  const val = bag[key];
  if (validate) return validate(val) ? val : fallback;
  return (val as T) ?? fallback;
}

export function loadNumberPref(key: string, fallback: number, min: number, max: number): number {
  const v = loadPref<unknown>(key, fallback);
  if (typeof v === "number" && Number.isFinite(v)) {
    return Math.max(min, Math.min(max, v));
  }
  return fallback;
}

export function loadBoolPref(key: string, fallback: boolean): boolean {
  const v = loadPref<unknown>(key, fallback);
  return typeof v === "boolean" ? v : fallback;
}

export function savePref<T>(key: string, value: T): void {
  const bag = readBag();
  if (bag[key] === value) return;
  bag[key] = value;
  flushBag(bag);
}

const TAB_TO_SLUG: Record<NavTab, string> = {
  list: "list",
  guide: "guide",
  stickers: "poster",
  map: "map",
  routes: "routes",
  timeline: "timeline",
};

const SLUG_TO_TAB: Record<string, NavTab> = {
  list: "list",
  guide: "guide",
  poster: "stickers",
  stickers: "stickers",
  map: "map",
  routes: "routes",
  timeline: "timeline",
};

export function isNavTab(v: unknown): v is NavTab {
  return v === "list" || v === "guide" || v === "stickers" || v === "map" || v === "routes" || v === "timeline";
}

export function parseNavHash(hash: string): Partial<NavState> | null {
  const raw = hash.replace(/^#\/?/, "").trim();
  if (!raw) return null;
  const [slugPart, queryPart] = raw.split("?", 2);
  const tab = SLUG_TO_TAB[slugPart.toLowerCase()];
  if (!tab) return null;
  const params = new URLSearchParams(queryPart ?? "");
  return {
    tab,
    country: (params.get("country") ?? "").toUpperCase(),
    year: params.get("year") ?? "",
  };
}

export function buildNavHash(nav: NavState): string {
  const slug = TAB_TO_SLUG[nav.tab] ?? "list";
  const params = new URLSearchParams();
  if (nav.country) params.set("country", nav.country);
  if (nav.year) params.set("year", nav.year);
  const qs = params.toString();
  return qs ? `#${slug}?${qs}` : `#${slug}`;
}

export function loadInitialNavState(): NavState {
  const savedCountry = loadPref<string>("nav.country", "", (v): v is string => typeof v === "string");
  const savedYear = loadPref<string>("nav.year", "", (v): v is string => typeof v === "string");

  if (typeof window !== "undefined") {
    const fromHash = parseNavHash(window.location.hash);
    if (fromHash?.tab) {
      return {
        tab: fromHash.tab,
        country: fromHash.country ?? "",
        year: fromHash.year ?? "",
      };
    }
  }

  return {
    tab: "guide",
    country: savedCountry,
    year: savedYear,
  };
}

export function parseSelectedYears(yearStr: string): string[] {
  if (!yearStr) return [];
  const seen = new Set<string>();
  for (const part of yearStr.split(",")) {
    const trimmed = part.trim();
    if (/^\d{4}$/.test(trimmed)) seen.add(trimmed);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

export function serializeSelectedYears(years: Iterable<string>, allAvailableYears?: string[]): string {
  const unique = [...new Set([...years].map(y => y.trim()).filter(y => /^\d{4}$/.test(y)))].sort((a, b) =>
    a.localeCompare(b),
  );
  if (!unique.length) return "";
  if (allAvailableYears && allAvailableYears.length > 0 && unique.length >= allAvailableYears.length) {
    const set = new Set(unique);
    if (allAvailableYears.every(y => set.has(y))) return "";
  }
  return unique.join(",");
}

export function matchesSelectedYears(date: string | undefined, yearStr: string): boolean {
  if (!yearStr) return true;
  if (!date || date.length < 4) return false;
  const y = date.slice(0, 4);
  if (yearStr.length === 4) return y === yearStr;
  return parseSelectedYears(yearStr).includes(y);
}

export function formatYearSelection(yearStr: string, isKo: boolean, opts?: { compact?: boolean }): string {
  const years = parseSelectedYears(yearStr);
  if (!years.length) return isKo ? "전체 기간" : "All Years";
  if (years.length === 1) {
    return opts?.compact ? years[0] : isKo ? `${years[0]}년` : years[0];
  }
  if (years.length === 2) {
    return `${years[0]}·${years[1]}`;
  }
  const nums = years.map(Number);
  const contiguous = nums.every((n, idx) => idx === 0 || n === nums[idx - 1] + 1);
  if (contiguous) {
    return `${years[0]}–${years[years.length - 1]}`;
  }
  if (opts?.compact) {
    return isKo ? `${years[years.length - 1]} 외 ${years.length - 1}년` : `${years[years.length - 1]} +${years.length - 1}`;
  }
  return years.join(", ");
}

export function saveNavPrefs(nav: NavState): void {
  savePref("nav.country", nav.country);
  savePref("nav.year", nav.year);
}
