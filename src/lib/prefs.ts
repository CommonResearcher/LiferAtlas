// Resilient localStorage & URL hash navigation preferences helper.

export type NavTab = "list" | "guide" | "stickers" | "map" | "timeline";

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
  timeline: "timeline",
};

const SLUG_TO_TAB: Record<string, NavTab> = {
  list: "list",
  guide: "guide",
  poster: "stickers",
  stickers: "stickers",
  map: "map",
  timeline: "timeline",
};

export function isNavTab(v: unknown): v is NavTab {
  return v === "list" || v === "guide" || v === "stickers" || v === "map" || v === "timeline";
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
  const savedTab = loadPref<NavTab>("nav.tab", "list", isNavTab);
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
    tab: savedTab,
    country: savedCountry,
    year: savedYear,
  };
}

export function saveNavPrefs(nav: NavState): void {
  savePref("nav.tab", nav.tab);
  savePref("nav.country", nav.country);
  savePref("nav.year", nav.year);
}
