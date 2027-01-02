import { countUsage } from "../lib/usage";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  BookOpen,
  CalendarDays,
  Check,
  ExternalLink,
  FileImage,
  Globe,
  List,
  Map as MapIcon,
  Route,
  Search,
  Settings,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { FamilyFilter, familyKey } from "./family-filter";
import { BirdStickerPoster, loadStickerDict, type StickerDict, type StickerSpecies } from "./bird-stickers";
import { LifeListTimeline } from "./lifelist-timeline";
import {
  GuideObservationDates,
  GuidePhoto,
  GuideRangeMap,
  GuideSeasonBarChart,
  GuideSizeScale,
  GuideSpeciesStatusRow,
  GuideTraits,
  RegionGlobeIcon,
  resolveObservedMonths,
  SpeciesBrandLinks,
  SpeciesCountIcon,
  SpeciesStickerArt,
} from "./species-detail-parts";
import {
  loadGbifCountryFrequencies,
  peekGbifCountryFrequencies,
  type CountryFrequencyData,
} from "../lib/gbif-range";
import { speciesKey, type LifeListEntry, type StoredLifeList } from "../lib/life-list";
import {
  buildNavHash,
  formatYearSelection,
  isNavTab,
  loadInitialNavState,
  loadPref,
  matchesSelectedYears,
  parseSelectedYears,
  savePref,
  parseNavHash,
  saveNavPrefs,
  serializeSelectedYears,
  type NavState,
  type NavTab,
} from "../lib/prefs";
import { countryCodeOfSp, countryName } from "bird-taxonomy/regions";
import type { FamilyInfo } from "bird-taxonomy/lookup";
import {
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  FONT_SCALE_STEP,
  FONT_SCALE_STOPS,
  useFontScale,
} from "../lib/font-scale";
import { useLang } from "../lib/i18n";

const LifeListGuide = lazy(() => import("./lifelist-guide"));
const LifeListMap = lazy(() => import("./lifelist-map"));
const LifeListRoutes = lazy(() => import("./lifelist-routes"));

export type SummarySpecies = {
  key: string;
  rawName: string;
  displayName: string;
  subEnglish?: string;
  scientific?: string;
  english?: string;
  korean?: string;
  code?: string;
  url?: string;
  taxonOrder?: number;
  family?: FamilyInfo;
  date?: string;
  observationCount?: number;
  countryObservationCount?: number;
  loc?: string;
  sp?: string;
  countryCode?: string;
  countryLabel?: string;
  locId?: string;
  subId?: string;
  latestDate?: string;
  latestLoc?: string;
  latestLocId?: string;
  latestSubId?: string;
  countryLatestDate?: string;
  countryLatestLoc?: string;
  countryLatestLocId?: string;
  countryLatestSubId?: string;
  observedMonths?: number[];
  countryObservedMonths?: number[];
  mediaIds?: string[];
  countryMediaIds?: string[];
  lat?: number;
  lon?: number;
  order: number;
};

const hasHangul = (s: string) => /[가-힣]/.test(s.normalize("NFC"));

const normalizeRegionQuery = (value: string) => value.trim().toLowerCase().replace(/\s+/g, "");

function countryFlag(code: string): string {
  const cc = code.trim().toUpperCase();
  if (cc === "XX") return "🌊";
  if (!/^[A-Z]{2}$/.test(cc)) return "";
  return String.fromCodePoint(0x1f1e6 + cc.charCodeAt(0) - 65, 0x1f1e6 + cc.charCodeAt(1) - 65);
}

function isDesktopSplitWidth() {
  return typeof window !== "undefined" && window.matchMedia("(min-width: 1000px)").matches;
}

function subscribeToSplitWidth(update: () => void) {
  window.addEventListener("resize", update);
  return () => window.removeEventListener("resize", update);
}

export function LifeListSummary({
  lifeList,
  routesOnly = false,
  fromPlanner,
  uploading,
  uploadError,
  onUploadFile,
  onClear,
}: {
  lifeList: StoredLifeList;
  routesOnly?: boolean;
  fromPlanner?: boolean;
  uploading?: boolean;
  uploadError?: string;
  onUploadFile?: (file: File) => void;
  onClear?: () => void;
}) {
  const { lang, isKo, setLang, L } = useLang();
  const { fontScale, setFontScale } = useFontScale();
  const [initialNav] = useState<NavState>(() => {
    if (!routesOnly) return loadInitialNavState();
    const hash = parseNavHash(window.location.hash);
    return { tab: "routes", country: hash?.country ?? "", year: hash?.year ?? "" };
  });
  const [tab, setTab] = useState<NavTab>(initialNav.tab);
  const countedTab = useRef<NavTab | null>(null);
  useEffect(() => {
    if (countedTab.current === tab) return;
    countedTab.current = tab;
    countUsage(tab);
  }, [tab]);

  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
  const [regionModalOpen, setRegionModalOpen] = useState(false);
  const [regionQuery, setRegionQuery] = useState("");
  const [yearModalOpen, setYearModalOpen] = useState(false);
  const [dictionary, setDictionary] = useState<typeof import("bird-taxonomy/lookup")>();
  const [mobileApp, setMobileApp] = useState(false);
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState(initialNav.country);
  const [routeRange, setRouteRange] = useState(() => {
    if (fromPlanner) return null;
    const saved = loadPref<{ start: string; end: string } | null>("routes.dateRange", null);
    const validDate = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
    return saved && validDate(saved.start) && validDate(saved.end) && saved.start <= saved.end ? saved : null;
  });
  const [rangeDraft, setRangeDraft] = useState({ start: "", end: "" });
  const [editingRange, setEditingRange] = useState(false);
  const [year, setYear] = useState(initialNav.year);
  const [stickerDict, setStickerDict] = useState<StickerDict | null>(null);
  const [listCountryFreq, setListCountryFreq] = useState<CountryFrequencyData | null | undefined>(null);
  const [guideRegions, setGuideRegions] = useState<Record<string, string> | null>(null);
  const [openListSpecies, setOpenListSpecies] = useState<string | null>(null);
  const listSpeciesHistoryRef = useRef(false);
  const [image, expand] = useState<{ name: string; src: string; original?: string; sticker?: boolean }>();
  const preview = useRef<HTMLDialogElement>(null);
  const summarySectionRef = useRef<HTMLElement>(null);
  const appSettingsRef = useRef<HTMLDialogElement>(null);
  const regionDialogRef = useRef<HTMLDialogElement>(null);
  const yearDialogRef = useRef<HTMLDialogElement>(null);
  const csvPicker = useRef<HTMLInputElement>(null);
  const navRef = useRef<NavState>({ tab, country, year });
  navRef.current = { tab, country, year };
  const prevLifeListSigRef = useRef(`${lifeList.updatedAt}|${lifeList.sourceName}`);

  useEffect(() => {
    setMobileApp(
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1),
    );
    if (!routesOnly) import("bird-taxonomy/lookup").then(setDictionary).catch(() => {});
  }, [routesOnly]);

  const selectListSpecies = useCallback((nextKey: string | null) => {
    if (nextKey !== null) {
      try {
        const baseState = window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {};
        if (!listSpeciesHistoryRef.current) {
          window.history.pushState({ ...baseState, listSpecies: nextKey }, "", window.location.href);
          listSpeciesHistoryRef.current = true;
        } else {
          window.history.replaceState({ ...baseState, listSpecies: nextKey }, "", window.location.href);
        }
      } catch {}
      setOpenListSpecies(nextKey);
      return;
    }
    setOpenListSpecies(null);
    if (listSpeciesHistoryRef.current) {
      listSpeciesHistoryRef.current = false;
      try {
        if ((window.history.state as { listSpecies?: unknown } | null)?.listSpecies) {
          window.history.back();
        }
      } catch {}
    }
  }, []);

  useEffect(() => {
    listSpeciesHistoryRef.current = false;
    setOpenListSpecies(null);
    summarySectionRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  useEffect(() => {
    if (tab !== "list" || stickerDict) return;
    let active = true;
    void loadStickerDict().then(next => {
      if (active && next) setStickerDict(next);
    });
    return () => { active = false; };
  }, [tab, stickerDict]);

  useLayoutEffect(() => {
    if (image) preview.current?.showModal();
  }, [image]);

  useEffect(() => {
    const el = appSettingsRef.current;
    if (!el) return;
    if (appSettingsOpen && !el.open) el.showModal();
    else if (!appSettingsOpen && el.open) el.close();
  }, [appSettingsOpen]);

  useEffect(() => {
    const el = regionDialogRef.current;
    if (!el) return;
    if (regionModalOpen && !el.open) el.showModal();
    else if (!regionModalOpen && el.open) el.close();
  }, [regionModalOpen]);

  useEffect(() => {
    const el = yearDialogRef.current;
    if (!el) return;
    if (yearModalOpen && !el.open) el.showModal();
    else if (!yearModalOpen && el.open) el.close();
  }, [yearModalOpen]);

  const toSummarySpecies = useMemo(() => {
    return (entry: LifeListEntry, idx: number): SummarySpecies => {
      const info = dictionary?.lookup(entry.name || entry.sci, undefined, entry.sci || undefined);
      const code = info?.code;
      const key = code ? `code:${code}` : `raw:${speciesKey(entry.sci || entry.name)}`;
      const cc = countryCodeOfSp(entry.sp);
      const cLabel = cc ? countryName(cc, lang) : undefined;
      const preferredInput = entry.name || entry.sci;
      const scientific = entry.sci || info?.scientific;
      const displayName =
        lang === "en"
          ? (info?.english ?? (!hasHangul(preferredInput) ? preferredInput : undefined) ?? scientific ?? preferredInput)
          : hasHangul(preferredInput)
            ? preferredInput
            : (info?.korean ?? info?.english ?? preferredInput);
      const subEnglish =
        lang === "ko" && hasHangul(displayName)
          ? (info?.english ??
            (!hasHangul(preferredInput) && speciesKey(preferredInput) !== speciesKey(scientific ?? "")
              ? preferredInput
              : undefined))
          : undefined;
      const url =
        code && /^[a-z0-9]+$/.test(code)
          ? (mobileApp ? "https://merlinbirds.org/species/" : "https://ebird.org/species/") + code
          : undefined;
      return {
        key,
        rawName: preferredInput,
        displayName,
        subEnglish,
        scientific,
        english: info?.english,
        korean: info?.korean,
        code,
        url,
        taxonOrder: info?.taxonOrder,
        family: info?.family,
        date: entry.date,
        observationCount: entry.observationCount,
        countryObservationCount: entry.countryObservationCount,
        loc: entry.loc,
        sp: entry.sp,
        countryCode: cc || undefined,
        countryLabel: cLabel,
        locId: entry.locId,
        subId: entry.subId,
        latestDate: entry.latestDate,
        latestLoc: entry.latestLoc,
        latestLocId: entry.latestLocId,
        latestSubId: entry.latestSubId,
        countryLatestDate: entry.countryLatestDate,
        countryLatestLoc: entry.countryLatestLoc,
        countryLatestLocId: entry.countryLatestLocId,
        countryLatestSubId: entry.countryLatestSubId,
        observedMonths: entry.observedMonths,
        countryObservedMonths: entry.countryObservedMonths,
        mediaIds: entry.mediaIds,
        countryMediaIds: entry.countryMediaIds,
        lat: entry.lat,
        lon: entry.lon,
        order: entry.order ?? idx + 1,
      };
    };
  }, [dictionary, mobileApp, lang]);

  const { worldSpecies, countrySpeciesMap } = useMemo(() => {
    const rawEntries: LifeListEntry[] = lifeList.entries.length
      ? lifeList.entries
      : lifeList.scientific.length
        ? lifeList.scientific.map((sci, i) => ({ sci, name: sci, order: i + 1 }))
        : lifeList.names.map((name, i) => ({ sci: "", name, order: i + 1 }));

    const mergeMediaIds = (primary?: string[], secondary?: string[]): string[] | undefined => {
      if (!primary?.length && !secondary?.length) return undefined;
      const seen = new Set<string>();
      const out: string[] = [];
      for (const list of [primary, secondary]) {
        if (!list) continue;
        for (const id of list) {
          if (seen.has(id)) continue;
          seen.add(id);
          out.push(id);
          if (out.length >= 12) return out;
        }
      }
      return out.length ? out : undefined;
    };

    const mergeSpecies = (prev: SummarySpecies, candidate: SummarySpecies): SummarySpecies => {
      const preferCandidate = Boolean(candidate.date && (!prev.date || candidate.date < prev.date));
      const base = preferCandidate ? candidate : prev;
      const other = preferCandidate ? prev : candidate;
      const baseLatest = base.latestDate ?? base.date;
      const otherLatest = other.latestDate ?? other.date;
      const useOtherLatest = Boolean(otherLatest && (!baseLatest || otherLatest > baseLatest));
      const months = new Set<number>([
        ...(resolveObservedMonths(base) ?? []),
        ...(resolveObservedMonths(other) ?? []),
      ]);
      const mediaIds = mergeMediaIds(base.mediaIds, other.mediaIds);
      const countryMediaIds = mergeMediaIds(base.countryMediaIds, other.countryMediaIds);
      return {
        ...base,
        ...(useOtherLatest ? {
          latestDate: other.latestDate ?? other.date,
          latestLoc: other.latestDate ? other.latestLoc : other.loc,
          latestLocId: other.latestDate ? other.latestLocId : other.locId,
          latestSubId: other.latestDate ? other.latestSubId : other.subId,
        } : {}),
        ...(months.size > 0 ? { observedMonths: [...months].sort((a, b) => a - b) } : {}),
        ...(mediaIds ? { mediaIds } : {}),
        ...(countryMediaIds ? { countryMediaIds } : {}),
      };
    };

    const worldSeen = new Map<string, SummarySpecies>();
    rawEntries.forEach((entry, idx) => {
      const candidate = toSummarySpecies(entry, idx);
      const prev = worldSeen.get(candidate.key);
      worldSeen.set(candidate.key, prev ? mergeSpecies(prev, candidate) : candidate);
    });
    const worldList = [...worldSeen.values()];

    const byCountry = new Map<string, Map<string, SummarySpecies>>();
    const addCountryCandidate = (candidate: SummarySpecies) => {
      if (!candidate.countryCode) return;
      let map = byCountry.get(candidate.countryCode);
      if (!map) {
        map = new Map<string, SummarySpecies>();
        byCountry.set(candidate.countryCode, map);
      }
      const prev = map.get(candidate.key);
      map.set(candidate.key, prev ? mergeSpecies(prev, candidate) : candidate);
    };

    for (const s of worldList) {
      addCountryCandidate({
        ...s,
        observationCount: s.countryObservationCount,
        latestDate: s.countryLatestDate,
        latestLoc: s.countryLatestLoc,
        latestLocId: s.countryLatestLocId,
        latestSubId: s.countryLatestSubId,
        observedMonths: s.countryObservedMonths,
        mediaIds: mergeMediaIds(s.countryMediaIds, s.mediaIds),
      });
    }
    (lifeList.countryEntries ?? []).forEach((entry, idx) => {
      const candidate = toSummarySpecies(entry, idx);
      const worldFallback = worldSeen.get(candidate.key)?.mediaIds;
      addCountryCandidate({
        ...candidate,
        mediaIds: mergeMediaIds(candidate.mediaIds, worldFallback),
      });
    });

    const countryMap = new Map<string, SummarySpecies[]>();
    for (const [cc, m] of byCountry) countryMap.set(cc, [...m.values()]);
    return { worldSpecies: worldList, countrySpeciesMap: countryMap };
  }, [lifeList, toSummarySpecies]);

  const countryOptions = useMemo(() => {
    const list: { code: string; label: string; count: number }[] = [];
    for (const [code, arr] of countrySpeciesMap) {
      list.push({ code, label: arr[0]?.countryLabel || countryName(code, lang), count: arr.length });
    }
    return list.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, lang));
  }, [countrySpeciesMap, lang]);

  const isAllowedCountry = useCallback(
    (code: string, targetTab: NavTab) => {
      if (!code) return false;
      if (countrySpeciesMap.has(code)) return true;
      if (targetTab !== "guide") return false;
      return guideRegions ? Object.hasOwn(guideRegions, code) : /^[A-Z]{2}$/.test(code);
    },
    [countrySpeciesMap, guideRegions],
  );

  useEffect(() => {
    if (guideRegions !== null) return;
    const needsGuideRegions =
      tab === "guide" && (regionModalOpen || (Boolean(country) && !countrySpeciesMap.has(country)));
    if (!needsGuideRegions) return;
    let active = true;
    import("bird-taxonomy/data/guide-regions.json")
      .then(({ default: data }) => { if (active) setGuideRegions(data); })
      .catch(() => {});
    return () => { active = false; };
  }, [tab, regionModalOpen, country, countrySpeciesMap, guideRegions]);

  const effectiveCountry = isAllowedCountry(country, tab) ? country : "";

  useEffect(() => {
    if (tab !== "list" || !effectiveCountry || effectiveCountry === "XX") {
      setListCountryFreq(null);
      return;
    }
    const cached = peekGbifCountryFrequencies(effectiveCountry);
    if (cached) {
      setListCountryFreq(cached);
      return;
    }
    let active = true;
    setListCountryFreq(undefined);
    void loadGbifCountryFrequencies(effectiveCountry).then(data => {
      if (active) setListCountryFreq(data);
    });
    return () => { active = false; };
  }, [tab, effectiveCountry]);

  const activeSpecies = useMemo(
    () => (effectiveCountry ? (countrySpeciesMap.get(effectiveCountry) ?? []) : worldSpecies),
    [effectiveCountry, countrySpeciesMap, worldSpecies],
  );

  const yearItems = useCallback((target: NavTab, code: string) => {
    if (target === "routes" && lifeList.checklists?.length) {
      return code ? lifeList.checklists.filter(c => c.cc?.toUpperCase() === code) : lifeList.checklists;
    }
    return code ? countrySpeciesMap.get(code) ?? [] : worldSpecies;
  }, [countrySpeciesMap, worldSpecies, lifeList.checklists]);
  const yearOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of yearItems(tab, effectiveCountry)) {
      const y = s.date?.slice(0, 4);
      if (y) counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [yearItems, tab, effectiveCountry]);

  const availableYears = useMemo(() => yearOptions.map(([y]) => y), [yearOptions]);

  const selectedYearList = useMemo(() => {
    const avail = new Set(availableYears);
    return parseSelectedYears(year).filter(y => avail.has(y));
  }, [year, availableYears]);

  const effectiveYear = useMemo(
    () => serializeSelectedYears(selectedYearList, availableYears),
    [selectedYearList, availableYears],
  );

  const navigate = useCallback(
    (patch: Partial<NavState>, mode: "push" | "replace" = "push") => {
      const prev = navRef.current;
      const nextTab = routesOnly ? "routes" : patch.tab ?? prev.tab;
      const rawCountry = patch.country !== undefined ? patch.country : prev.country;
      const nextCountry = isAllowedCountry(rawCountry, nextTab) ? rawCountry : "";
      let nextYear = patch.year !== undefined ? patch.year : prev.year;
      if (nextYear) {
        const pool = yearItems(nextTab, nextCountry);
        const poolYears = new Set<string>();
        for (const s of pool) {
          const y = s.date?.slice(0, 4);
          if (y) poolYears.add(y);
        }
        const kept = parseSelectedYears(nextYear).filter(y => poolYears.has(y));
        nextYear = serializeSelectedYears(kept, [...poolYears]);
      }
      if (nextTab === prev.tab && nextCountry === prev.country && nextYear === prev.year) {
        return;
      }
      const next: NavState = { tab: nextTab, country: nextCountry, year: nextYear };
      navRef.current = next;
      setTab(next.tab);
      setCountry(next.country);
      setYear(next.year);
      if (!fromPlanner && !routesOnly) saveNavPrefs(next);
      try {
        const hash = buildNavHash(next);
        if (mode === "push") window.history.pushState(next, "", hash);
        else window.history.replaceState(next, "", hash);
      } catch {}
    },
    [yearItems, isAllowedCountry, routesOnly, fromPlanner],
  );

  const handleTabChange = useCallback((nextTab: NavTab) => navigate({ tab: nextTab }), [navigate]);
  const handleCountryChange = useCallback((nextCountry: string) => navigate({ country: nextCountry }), [navigate]);
  const handleYearChange = useCallback((nextYear: string) => navigate({ year: nextYear }), [navigate]);
  const toggleYearOption = useCallback(
    (targetYear: string) => {
      const current = new Set(parseSelectedYears(effectiveYear));
      if (current.has(targetYear)) current.delete(targetYear);
      else current.add(targetYear);
      handleYearChange(serializeSelectedYears(current, availableYears));
    },
    [effectiveYear, availableYears, handleYearChange],
  );

  useEffect(() => {
    const initial: NavState = {
      tab: initialNav.tab,
      country: effectiveCountry,
      year: effectiveYear,
    };
    navRef.current = initial;
    if (country !== initial.country) setCountry(initial.country);
    if (year !== initial.year) setYear(initial.year);
    if (!fromPlanner && !routesOnly) saveNavPrefs(initial);
    try {
      window.history.replaceState(initial, "", buildNavHash(initial));
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      const st = e.state as Partial<NavState> | null;
      const fromHash = parseNavHash(window.location.hash);
      const next: NavState =
        st && isNavTab(st.tab)
          ? {
              tab: st.tab,
              country: typeof st.country === "string" ? st.country : "",
              year: typeof st.year === "string" ? st.year : "",
            }
          : fromHash?.tab
            ? {
                tab: fromHash.tab,
                country: fromHash.country ?? "",
                year: fromHash.year ?? "",
              }
            : { tab: "guide", country: "", year: "" };
      if (routesOnly) next.tab = "routes";
      navRef.current = next;
      setTab(next.tab);
      setCountry(next.country);
      setYear(next.year);
      const nextListKey = typeof (e.state as { listSpecies?: unknown } | null)?.listSpecies === "string"
        ? (e.state as { listSpecies: string }).listSpecies
        : null;
      listSpeciesHistoryRef.current = Boolean(nextListKey);
      setOpenListSpecies(nextListKey);
      setAppSettingsOpen(false);
      if (preview.current?.open) preview.current.close();
      expand(undefined);
      if (!fromPlanner && !routesOnly) saveNavPrefs(next);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const sig = `${lifeList.updatedAt}|${lifeList.sourceName}`;
    if (prevLifeListSigRef.current === sig) return;
    prevLifeListSigRef.current = sig;
    setQuery("");
    navigate({ country: "", year: "" }, "replace");
  }, [lifeList.updatedAt, lifeList.sourceName, navigate]);

  const term = speciesKey(query);
  const yearSpecies = useMemo(() => {
    if (tab === "guide" || !effectiveYear) return activeSpecies;
    return activeSpecies.filter(s => matchesSelectedYears(s.date, effectiveYear));
  }, [activeSpecies, effectiveYear, tab]);

  const [selectedFamilies, setSelectedFamilies] = useState<string[] | null>(() =>
    fromPlanner ? null : loadPref<string[] | null>("summary.selectedFamilies", null,
      (v): v is string[] | null => v === null || (Array.isArray(v) && v.every(x => typeof x === "string"))),
  );
  useEffect(() => {
    if (!fromPlanner) savePref("summary.selectedFamilies", selectedFamilies);
  }, [selectedFamilies, fromPlanner]);

  const scopedSpecies = useMemo(() => {
    if (tab === "guide" || !selectedFamilies || !dictionary) return yearSpecies;
    const selected = new Set(selectedFamilies);
    return yearSpecies.filter(row => selected.has(familyKey(row.family)));
  }, [yearSpecies, selectedFamilies, dictionary, tab]);

  const filtered = useMemo(() => {
    if (!term) return scopedSpecies;
    return scopedSpecies.filter(s =>
      [
        s.displayName,
        s.rawName,
        s.subEnglish,
        s.english,
        s.korean,
        s.scientific,
        s.family?.korean,
        s.family?.english,
        s.family?.scientific,
        s.loc,
        s.countryLabel,
        s.sp,
        s.date,
      ].some(v => v && speciesKey(v).includes(term)),
    );
  }, [scopedSpecies, term]);

  const taxonomicResults = useMemo(() => {
    return [...filtered].sort((a, b) => {
      const ao = a.taxonOrder ?? Number.POSITIVE_INFINITY;
      const bo = b.taxonOrder ?? Number.POSITIVE_INFINITY;
      return ao !== bo ? ao - bo : a.displayName.localeCompare(b.displayName, "ko");
    });
  }, [filtered]);

  const taxonomicYearResults = useMemo(() => {
    return [...scopedSpecies].sort((a, b) => {
      const ao = a.taxonOrder ?? Number.POSITIVE_INFINITY;
      const bo = b.taxonOrder ?? Number.POSITIVE_INFINITY;
      return ao !== bo ? ao - bo : a.displayName.localeCompare(b.displayName, "ko");
    });
  }, [scopedSpecies]);

  const [listLimit, setListLimit] = useState(120);
  const listPanelRef = useRef<HTMLDivElement>(null);
  const listSplitLeftRef = useRef<HTMLDivElement>(null);
  const listDetailBodyRef = useRef<HTMLDivElement>(null);
  const listSentinelRef = useRef<HTMLDivElement>(null);
  const listContentHeaderRef = useRef<HTMLDivElement>(null);
  const activeListRowRef = useRef<HTMLDivElement>(null);
  const isSplitDesktop = useSyncExternalStore(subscribeToSplitWidth, isDesktopSplitWidth, () => false);
  const selectedListRow = useMemo(() => {
    if (!openListSpecies) return null;
    return scopedSpecies.find(row => row.key === openListSpecies) ?? null;
  }, [openListSpecies, scopedSpecies]);
  const listSplitOpen = tab === "list" && isSplitDesktop && selectedListRow !== null;

  useEffect(() => {
    setListLimit(120);
  }, [effectiveCountry, effectiveYear, selectedFamilies, query, lifeList.updatedAt, lifeList.sourceName]);

  useEffect(() => {
    listSpeciesHistoryRef.current = false;
    setOpenListSpecies(null);
  }, [effectiveCountry, effectiveYear, selectedFamilies]);

  useLayoutEffect(() => {
    listDetailBodyRef.current?.scrollTo({ top: 0 });
  }, [openListSpecies]);

  useLayoutEffect(() => {
    if (tab !== "list") return;
    const panel = listPanelRef.current;
    const bar = listContentHeaderRef.current;
    if (!panel) return;
    const syncHeaderHeight = () => {
      const h = bar ? Math.round(bar.getBoundingClientRect().height) : 0;
      panel.style.setProperty("--list-controls-height", `${h}px`);
    };
    syncHeaderHeight();
    if (!bar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncHeaderHeight);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [tab, fontScale, listSplitOpen]);

  useLayoutEffect(() => {
    if (tab !== "list") return;
    const row = openListSpecies ? activeListRowRef.current : null;
    if (!row) return;
    if (listSplitOpen) {
      const scroller = listSplitLeftRef.current;
      if (!scroller) return;
      const topOffset = listContentHeaderRef.current?.offsetHeight ?? 0;
      const rowRect = row.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      if (rowRect.top < scrollerRect.top + topOffset) {
        scroller.scrollTop += rowRect.top - (scrollerRect.top + topOffset);
      } else if (rowRect.bottom > scrollerRect.bottom) {
        scroller.scrollTop += rowRect.bottom - scrollerRect.bottom;
      }
      return;
    }
    const scroller = summarySectionRef.current;
    if (!scroller) return;
    const topOffset = listContentHeaderRef.current?.offsetHeight ?? 0;
    const target = Math.max(0, scroller.scrollTop + row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop - topOffset);
    const extraSpace = Math.max(0, Math.ceil(target + scroller.clientHeight - scroller.scrollHeight));
    if (extraSpace) scroller.style.setProperty("--list-scroll-space", `${extraSpace}px`);
    scroller.scrollTop = target;
    return () => { scroller.style.removeProperty("--list-scroll-space"); };
  }, [openListSpecies, listSplitOpen, tab]);

  useEffect(() => {
    if (tab !== "list" || listLimit >= taxonomicResults.length) return;
    const el = listSentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setListLimit(taxonomicResults.length);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setListLimit(prev => Math.min(taxonomicResults.length, prev + 120));
        }
      },
      { rootMargin: "420px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [tab, listLimit, taxonomicResults.length]);

  const visibleListRows = useMemo(
    () => (taxonomicResults.length > listLimit ? taxonomicResults.slice(0, listLimit) : taxonomicResults),
    [taxonomicResults, listLimit],
  );

  const familyGroups = useMemo(() => {
    type Group = { key: string; korean?: string; english?: string; scientific?: string; rows: SummarySpecies[] };
    const groups: Group[] = [];
    for (const row of visibleListRows) {
      const fam = row.family;
      const key = fam ? String(fam.index) : "other";
      const prev = groups.at(-1);
      if (prev && prev.key === key) prev.rows.push(row);
      else {
        groups.push({
          key,
          korean: fam ? (isKo && fam.korean ? fam.korean : undefined) : L("기타 · 미분류", "Other / Unclassified"),
          english: fam?.english || undefined,
          scientific: fam?.scientific || undefined,
          rows: [row],
        });
      }
    }
    return groups;
  }, [visibleListRows, isKo, L]);

  const stickerItems = useMemo<StickerSpecies[]>(() => {
    return taxonomicYearResults.map(row => ({
      key: row.key,
      name: row.displayName,
      code: row.code,
      english: row.subEnglish,
      scientific: row.scientific,
      url: row.url,
      spotsLabel: [row.date, row.countryLabel, row.loc].filter(Boolean).join(" · "),
    }));
  }, [taxonomicYearResults]);

  const periodSummary =
    yearOptions.length > 1
      ? `${yearOptions.at(-1)![0]} – ${yearOptions[0][0]}`
      : yearOptions.length === 1
        ? isKo
          ? `${yearOptions[0][0]}년`
          : yearOptions[0][0]
        : new Date(lifeList.updatedAt).toLocaleDateString(isKo ? "ko-KR" : "en-US");

  const activeCountryLabel = effectiveCountry
    ? (countryOptions.find(c => c.code === effectiveCountry)?.label ?? countryName(effectiveCountry, lang))
    : L("전 세계", "World");

  const worldMatchesRegionQuery =
    !regionQuery.trim() ||
    "전세계".includes(regionQuery.replace(/\s+/g, "")) ||
    "world".includes(regionQuery.trim().toLowerCase());

  const visibleCountryOptions = useMemo(() => {
    const q = normalizeRegionQuery(regionQuery);
    if (!q) return countryOptions;
    return countryOptions.filter(
      o =>
        normalizeRegionQuery(o.label).includes(q) ||
        normalizeRegionQuery(countryName(o.code, "ko")).includes(q) ||
        normalizeRegionQuery(countryName(o.code, "en")).includes(q) ||
        o.code.toLowerCase().includes(q),
    );
  }, [countryOptions, regionQuery]);

  const unvisitedCountryOptions = useMemo(() => {
    const q = normalizeRegionQuery(regionQuery);
    if (tab !== "guide" || !q || !guideRegions) return [];
    const list: { code: string; label: string }[] = [];
    for (const code of Object.keys(guideRegions)) {
      if (countrySpeciesMap.has(code)) continue;
      const labelKo = countryName(code, "ko");
      const labelEn = countryName(code, "en");
      if (
        normalizeRegionQuery(labelKo).includes(q) ||
        normalizeRegionQuery(labelEn).includes(q) ||
        code.toLowerCase().includes(q)
      ) {
        list.push({ code, label: lang === "en" ? labelEn : labelKo });
      }
    }
    return list.sort((a, b) => a.label.localeCompare(b.label, lang));
  }, [tab, regionQuery, guideRegions, countrySpeciesMap, lang]);

  const range = tab === "routes" ? routeRange : null;
  const selectRouteVisits = useCallback((dates: typeof routeRange) => {
    if (tab !== "routes") return [];
    return (lifeList.checklists ?? []).filter(c => {
      if (effectiveCountry && c.cc?.toUpperCase() !== effectiveCountry) return false;
      if (dates) return c.date >= dates.start && c.date <= dates.end;
      return !effectiveYear || matchesSelectedYears(c.date, effectiveYear);
    });
  }, [lifeList.checklists, effectiveCountry, effectiveYear, tab]);
  const routeVisits = useMemo(() => selectRouteVisits(range), [selectRouteVisits, range]);
  const filteredRouteChecklistsCount = routeVisits.length;
  const choosingDates = tab === "routes" && editingRange;
  const validDates = !!rangeDraft.start && !!rangeDraft.end && rangeDraft.start <= rangeDraft.end;
  const draftCount = useMemo(() => {
    if (!yearModalOpen || (choosingDates && !validDates)) return 0;
    return selectRouteVisits(choosingDates ? rangeDraft : null).length;
  }, [yearModalOpen, choosingDates, validDates, selectRouteVisits, rangeDraft]);

  const activeYearFullLabel = range ? `${range.start} – ${range.end}` : formatYearSelection(effectiveYear, isKo);
  const activeYearCompactLabel = formatYearSelection(effectiveYear, isKo, { compact: true });

  const filterLabel = [activeCountryLabel, effectiveYear ? activeYearFullLabel : ""]
    .filter(Boolean)
    .join(" · ");

  const toolbarMarkup = (
    <div className="toolbar">
      <div className="toolbar-global-filters" role="region" aria-label={tab === "routes" ? L("지역·연도 필터", "Region and year filters") : L("지역·연도·과 필터", "Region, year and family filters")}>
        {countryOptions.length > 0 && (
          <button
            type="button"
            className="toolbar-filter-btn toolbar-filter-country"
            aria-label={L("지역 선택", "Select region")}
            aria-haspopup="dialog"
            aria-expanded={regionModalOpen}
            data-filtered={effectiveCountry ? "true" : undefined}
            title={`${L("지역", "Region")}: ${activeCountryLabel}`}
            onClick={() => setRegionModalOpen(true)}
          >
            <RegionGlobeIcon />
            <span>{activeCountryLabel}</span>
            {tab === "routes" && (
              <svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor" style={{ flexShrink: 0 }} aria-hidden="true">
                <path d="M1.5 3h7L5 7.5z" />
              </svg>
            )}
          </button>
        )}
        {yearOptions.length > 0 && (
          <button
            type="button"
            className="toolbar-filter-btn toolbar-filter-year"
            aria-label={range ? L("기간 변경", "Change date range") + " " + activeYearFullLabel
              : tab === "routes" ? L("연도 및 기간 선택", "Select years or date range") : L("연도 선택", "Select year")}
            aria-haspopup="dialog"
            aria-expanded={yearModalOpen}
            data-filtered={range || effectiveYear ? "true" : undefined}
            title={`${L("연도", "Year")}: ${activeYearFullLabel}`}
            onClick={() => {
              setEditingRange(!!range);
              setRangeDraft(range ?? { start: "", end: "" });
              setYearModalOpen(true);
            }}
          >
            {range ? (
              <span className="route-period-label">
                <time dateTime={range.start}>{range.start}</time>
                <time dateTime={range.end}>{range.end}</time>
              </span>
            ) : <span>{activeYearCompactLabel}</span>}
            {tab === "routes" && (
              <svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor" style={{ flexShrink: 0 }} aria-hidden="true">
                <path d="M1.5 3h7L5 7.5z" />
              </svg>
            )}
          </button>
        )}
        {tab !== "routes" && (
          <FamilyFilter rows={yearSpecies} selectedFamilies={selectedFamilies}
            setSelectedFamilies={setSelectedFamilies} count={scopedSpecies.length} />
        )}
      </div>

      <div className="toolbar-right-actions">
        {tab === "routes" ? (
          <span
            className="toolbar-species-count"
            aria-live="polite"
            aria-label={isKo ? `체크리스트 ${filteredRouteChecklistsCount}건` : `${filteredRouteChecklistsCount} checklists`}
            title={isKo ? `체크리스트 ${filteredRouteChecklistsCount}건` : `${filteredRouteChecklistsCount} checklists`}
          >
            <Route size={14} aria-hidden="true" />
            <strong>{filteredRouteChecklistsCount}</strong>
          </span>
        ) : (
          <span
            className="toolbar-species-count"
            aria-live="polite"
            aria-label={isKo ? `${scopedSpecies.length}종` : `${scopedSpecies.length} species`}
            title={isKo ? `${scopedSpecies.length}종` : `${scopedSpecies.length} species`}
          >
            <SpeciesCountIcon />
            <strong>{scopedSpecies.length}</strong>
          </span>
        )}
      </div>
    </div>
  );

  const renderListSpeciesDetail = (row: SummarySpecies, isSplitPane: boolean) => {
    const firstYear = row.date?.match(/^(\d{4})-/)?.[1];
    const detailId = `list-detail-${row.key}`;
    const rowAliases = dictionary?.scientificAliasesForCode(row.code);
    const familyContext = isSplitPane && row.family
      ? (() => {
        const famTitle = (isKo && row.family.korean) || row.family.english || row.family.scientific;
        const order = row.family.order;
        const orderTitle = order ? ((isKo && order.korean) || order.scientific) : "";
        return [orderTitle, famTitle].filter(Boolean).join(" · ") || undefined;
      })()
      : undefined;
    const names = (
      <>
        <strong>{row.displayName}</strong>
        {(row.subEnglish || row.scientific) && (
          <span className="guide-species-taxonomy">
            {row.subEnglish && <span lang="en">{row.subEnglish}</span>}
            {row.scientific && <i>{row.scientific}</i>}
          </span>
        )}
      </>
    );
    return (
      <>
        <div className="guide-species-card">
          {isSplitPane ? (
            <div className="guide-species-art">
              <SpeciesStickerArt dict={stickerDict} code={row.code} />
            </div>
          ) : (
            <button
              type="button"
              className="guide-species-art guide-species-button"
              aria-label={L(`${row.displayName} 닫기`, `Close ${row.displayName}`)}
              aria-expanded={true}
              aria-controls={detailId}
              onClick={() => selectListSpecies(null)}
            >
              <SpeciesStickerArt dict={stickerDict} code={row.code} />
            </button>
          )}
        </div>
        <div id={detailId} className="guide-observation">
          <div className="guide-observation-heading">
            <div className="guide-observation-name">
              <GuideSpeciesStatusRow
                code={row.code}
                scientific={row.scientific}
                scientificAliases={rowAliases}
                country={effectiveCountry}
                countryFreq={listCountryFreq}
                countryFreqLoading={listCountryFreq === undefined}
                familyContext={familyContext}
              />
              {names}
            </div>
            {(firstYear || row.observationCount !== undefined) && (
              <div className="guide-observation-meta">
                {firstYear && (
                  <span
                    className="guide-first-year"
                    aria-label={L(`최초 관찰 연도 ${firstYear}년`, `First seen in ${firstYear}`)}
                    title={L("최초 관찰 연도", "First observed year")}
                  >
                    {firstYear}
                  </span>
                )}
                {row.observationCount !== undefined && (
                  <span
                    className="guide-sighting-count"
                    aria-label={L(`관찰 횟수 ${row.observationCount.toLocaleString(lang)}회`, `Sightings: ${row.observationCount.toLocaleString(lang)}`)}
                    title={L("관찰 횟수", "Sightings")}
                  >
                    {isKo ? `${row.observationCount.toLocaleString(lang)}회` : `${row.observationCount.toLocaleString(lang)}×`}
                  </span>
                )}
              </div>
            )}
          </div>
          <GuideObservationDates record={row} />
        </div>
        <div className="guide-reference-row">
          <GuidePhoto
            name={row.displayName}
            english={row.english || row.rawName}
            scientific={row.scientific}
            mediaIds={row.mediaIds}
            expandPhoto={expand}
          />
          <div className="guide-observation guide-reference-details">
            <GuideTraits code={row.code} />
            <SpeciesBrandLinks code={row.code} mobileApp={mobileApp} />
          </div>
        </div>
        <GuideSizeScale code={row.code} dict={stickerDict} />
        <GuideSeasonBarChart
          scientific={row.scientific}
          scientificAliases={rowAliases}
          country={effectiveCountry}
          observedMonths={resolveObservedMonths(row)}
        />
        <GuideRangeMap
          name={row.displayName}
          scientific={row.scientific}
          scientificAliases={rowAliases}
        />
      </>
    );
  };

  return (
    <>
      {!fromPlanner && <input
        hidden
        ref={csvPicker}
        type="file"
        accept=".csv,.zip,text/csv,application/zip,application/x-zip-compressed"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) {
            setAppSettingsOpen(false);
            onUploadFile?.(file);
          }
        }}
      />}

      <div className="summary-shell">
      <div className="summary-main">
      {uploadError && (
        <p role="alert" className="upload-error-bar">
          {uploadError}
        </p>
      )}

      {!lifeList.isFullExport && (
        <div className="summary-tip-bar" role="note">
          <span>
            {isKo ? (
              <>
                <strong>MyEBirdData.csv</strong>를 올리면 정확한 GPS 좌표와 국가별 최초 관찰 기준이 모두 활성화됩니다.
              </>
            ) : (
              <>
                Upload <strong>MyEBirdData.csv</strong> to enable exact GPS coordinates and per-country first-seen dates.
              </>
            )}
          </span>
        </div>
      )}

      <section ref={summarySectionRef} className="lifelist-summary-section">
        {tab !== "guide" && tab !== "list" && toolbarMarkup}

        {tab === "map" ? (
          <Suspense fallback={<p className="sticker-loading">{L("지도 준비 중…", "Loading map…")}</p>}>
            <LifeListMap
              items={scopedSpecies}
              country={effectiveCountry}
              year={effectiveYear}
              mobileApp={mobileApp}
            />
          </Suspense>
        ) : tab === "routes" ? (
          <Suspense fallback={<p className="sticker-loading">{L("경로 준비 중…", "Loading routes…")}</p>}>
            <LifeListRoutes
              checklists={lifeList.checklists}
              filteredChecklists={routeVisits}
              entries={lifeList.entries}
              countryEntries={lifeList.countryEntries}
              dictionary={dictionary}
              isFullExport={lifeList.isFullExport}
              country={effectiveCountry}
              year={range ? `${range.start}_${range.end}` : effectiveYear}
              onUploadFile={onUploadFile}
            />
          </Suspense>
        ) : tab === "timeline" ? (
          <LifeListTimeline
            items={scopedSpecies}
            selectedYear={effectiveYear}
            weekStart={0}
            mobileApp={mobileApp}
          />
        ) : tab === "guide" ? (
          <Suspense fallback={<p className="sticker-loading">{L("도감 준비 중…", "Loading field guide…")}</p>}>
            <LifeListGuide items={activeSpecies} worldwideItems={worldSpecies} country={effectiveCountry}
              mobileApp={mobileApp} expandPhoto={expand}
              onOpenRegion={() => setRegionModalOpen(true)}
              regionPickerOpen={regionModalOpen} />
          </Suspense>
        ) : tab === "stickers" ? (
          <div className="bird-panel">
            {!scopedSpecies.length ? (
              <div className="bird-list">
                <p>{L("조건에 맞는 관찰 종이 없습니다.", "No matching species found.")}</p>
              </div>
            ) : (
              <BirdStickerPoster
                items={stickerItems}
                title="LiferAtlas"
                period={effectiveYear ? "" : periodSummary}
                filterLabel={filterLabel}
                mobileApp={mobileApp}
                centerSubtitle="L I F E  L I S T"
              />
            )}
          </div>
        ) : (
          <div
            ref={listPanelRef}
            className="bird-panel bird-panel-list"
            data-species-open={openListSpecies ? "true" : undefined}
            data-split-open={listSplitOpen || undefined}
          >
            <div className="list-split">
              <div ref={listSplitLeftRef} className="list-split-left">
                {toolbarMarkup}
                <div ref={listContentHeaderRef} className="list-content-header">
                  <label className="guide-search">
                    <Search size={15} aria-hidden="true" />
                    <input
                      aria-label={L("종 검색", "Search species")}
                      type="search"
                      placeholder={L("한국어명, 영문명, 학명, 장소 검색", "Search species, family, country, location")}
                      value={query}
                      onChange={e => setQuery(e.target.value)}
                    />
                  </label>
                </div>

                {term && (
                  <p className="guide-match-count" role="status">
                    {isKo ? `검색 결과 ${taxonomicResults.length}종` : `${taxonomicResults.length} results`}
                  </p>
                )}

                <div className="bird-list">
                  {!filtered.length ? (
                    <p>{L("조건에 맞는 관찰 종이 없습니다.", "No matching species found.")}</p>
                  ) : (
                    familyGroups.map(group => (
                      <div className="family-group" key={group.key}>
                        {dictionary && (
                          <div className="family-header">
                            <span className="family-title">
                              <strong>
                                {group.korean || group.english || group.scientific || L("기타 · 미분류", "Other / Unclassified")}
                              </strong>
                              {group.korean ? (
                                group.english && (
                                  <span className="family-sub">
                                    {group.english} · <i>{group.scientific}</i>
                                  </span>
                                )
                              ) : (
                                group.scientific &&
                                group.english && (
                                  <span className="family-sub">
                                    <i>{group.scientific}</i>
                                  </span>
                                )
                              )}
                            </span>
                            <span className="family-count">
                              {isKo ? `${group.rows.length}종` : `${group.rows.length}`}
                            </span>
                          </div>
                        )}
                        {group.rows.map(row => {
                          const selected = openListSpecies === row.key;
                          const expandedInline = selected && !isSplitDesktop;
                          if (expandedInline) {
                            return (
                              <div ref={activeListRowRef} className="bird-row" key={row.key} data-expanded="true">
                                <div className="guide-species list-species-detail" data-seen="true" data-expanded="true">
                                  {renderListSpeciesDetail(row, false)}
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div
                              ref={selected ? activeListRowRef : undefined}
                              className="bird-row"
                              key={row.key}
                              data-selected={selected || undefined}
                            >
                              <div
                                className="species-name list-species-summary"
                                role="button"
                                tabIndex={0}
                                aria-expanded={selected}
                                onClick={() => selectListSpecies(selected ? null : row.key)}
                                onKeyDown={e => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    selectListSpecies(selected ? null : row.key);
                                  }
                                }}
                              >
                                <span className="list-species-sticker" aria-hidden="true">
                                  <SpeciesStickerArt dict={stickerDict} code={row.code} />
                                </span>
                                <div className="species-body">
                                  <div className="species-main">
                                    <strong>
                                      <span title={row.displayName}>{row.displayName}</span>
                                      {row.subEnglish && (
                                        <span lang="en" className="block text-xs font-normal text-slate-700">
                                          {row.subEnglish}
                                        </span>
                                      )}
                                      {row.scientific && (
                                        <i className="block text-xs font-normal text-slate-500">{row.scientific}</i>
                                      )}
                                    </strong>
                                    {(row.date || row.loc || row.countryLabel) && (
                                      <div className="lifelist-first-seen">
                                        {row.date && <time>{row.date}</time>}
                                        {(row.countryLabel || row.loc) && (
                                          <span title={[row.countryLabel, row.loc].filter(Boolean).join(" · ")}>
                                            {row.loc || row.countryLabel}
                                          </span>
                                        )}
                                        {row.subId && (
                                          <a
                                            href={`https://ebird.org/checklist/${row.subId}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            aria-label={`${row.displayName} ${L("eBird 체크리스트", "eBird checklist")}`}
                                            title={L("eBird 체크리스트 열기", "Open eBird checklist")}
                                            onClick={e => e.stopPropagation()}
                                          >
                                            <ExternalLink size={12} />
                                          </a>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ))
                  )}
                  {listLimit < taxonomicResults.length && (
                    <div ref={listSentinelRef} style={{ height: 1 }} aria-hidden="true" />
                  )}
                </div>
              </div>
              {listSplitOpen && selectedListRow && (
                <aside className="guide-split-detail" aria-label={selectedListRow.displayName}>
                  <button
                    type="button"
                    className="guide-split-close"
                    aria-label={L("닫기", "Close")}
                    onClick={() => selectListSpecies(null)}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                  <div ref={listDetailBodyRef} className="guide-split-species-body">
                    <div className="guide-species guide-split-species-card" data-seen="true" data-expanded="true">
                      {renderListSpeciesDetail(selectedListRow, true)}
                    </div>
                  </div>
                </aside>
              )}
            </div>
          </div>
        )}
      </section>
      </div>

      <nav className="summary-bottom-nav" aria-label={L("메뉴", "Navigation")}>
        <div className="summary-tabs" data-routes-only={routesOnly || undefined} role="tablist" aria-label={L("보기 방식", "View mode")}>
          {!routesOnly && <>
            <button type="button" role="tab" aria-label={L("도감", "Field guide")} aria-selected={tab === "guide"} aria-pressed={tab === "guide"} onClick={() => handleTabChange("guide")}>
              <BookOpen size={15} />
              <span>{L("도감", "Guide")}</span>
            </button>
            <button type="button" role="tab" aria-label={L("목록", "List")} aria-selected={tab === "list"} aria-pressed={tab === "list"} onClick={() => handleTabChange("list")}>
              <List size={15} />
              <span>{L("목록", "List")}</span>
            </button>
            <button type="button" role="tab" aria-label={L("포스터", "Poster")} aria-selected={tab === "stickers"} aria-pressed={tab === "stickers"} onClick={() => handleTabChange("stickers")}>
              <FileImage size={15} />
              <span>{L("포스터", "Poster")}</span>
            </button>
            <button type="button" role="tab" aria-label={L("지도", "Map")} aria-selected={tab === "map"} aria-pressed={tab === "map"} onClick={() => handleTabChange("map")}>
              <MapIcon size={15} />
              <span>{L("지도", "Map")}</span>
            </button>
          </>}
          <button type="button" role="tab" aria-label={L("경로", "Routes")} aria-selected={tab === "routes"} aria-pressed={tab === "routes"} onClick={() => handleTabChange("routes")}>
            <Route size={15} />
            <span>{L("경로", "Routes")}</span>
          </button>
          {!routesOnly && <>
            <button type="button" role="tab" aria-label={L("타임라인", "Timeline")} aria-selected={tab === "timeline"} aria-pressed={tab === "timeline"} onClick={() => handleTabChange("timeline")}>
              <CalendarDays size={15} />
              <span>{L("타임라인", "Timeline")}</span>
            </button>
          </>}
        </div>
        <button
          type="button"
          className="summary-app-settings"
          aria-label={L("전역 설정", "Settings")}
          title={L("전역 설정", "Settings")}
          aria-expanded={appSettingsOpen}
          onClick={() => { countUsage("settings"); setAppSettingsOpen(true); }}
        >
          <Settings size={16} />
          <span>{L("설정", "Settings")}</span>
        </button>
      </nav>
      </div>

      {/* Region Picker Modal Dialog */}
      <dialog
        ref={regionDialogRef}
        className="filter-picker-dialog"
        aria-label={L("지역 선택", "Select Region")}
        onClose={() => {
          setRegionModalOpen(false);
          setRegionQuery("");
        }}
        onClick={e => {
          if (e.target === e.currentTarget) setRegionModalOpen(false);
        }}
      >
        {regionModalOpen && (
          <>
            <header className="map-family-dialog-head">
              <div className="min-w-0">
                <h2>{L("지역 선택", "Select Region")}</h2>
                <small>
                  {effectiveCountry && !countrySpeciesMap.has(effectiveCountry)
                    ? (isKo ? `현재: ${activeCountryLabel} · 미방문` : `Current: ${activeCountryLabel} · Not visited`)
                    : isKo
                      ? `현재: ${activeCountryLabel} · ${activeSpecies.length}종`
                      : `Current: ${activeCountryLabel} · ${activeSpecies.length} species`}
                </small>
              </div>
              <button
                type="button"
                className="plain"
                aria-label={L("닫기", "Close")}
                onClick={() => setRegionModalOpen(false)}
              >
                <X size={18} />
              </button>
            </header>

            {(tab === "guide" || countryOptions.length > 6) && (
              <div className="filter-picker-search">
                <label className="guide-search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label={L("지역 검색", "Search region")}
                    placeholder={
                      tab === "guide"
                        ? L("국가 이름 또는 코드 검색 (미방문 국가 포함)", "Search country name or code (incl. unvisited)")
                        : L("국가 이름 또는 코드 검색", "Search country name or code")
                    }
                    value={regionQuery}
                    onChange={e => setRegionQuery(e.target.value)}
                  />
                </label>
              </div>
            )}

            <div className="filter-picker-scroll">
              <div className="filter-picker-grid" role="radiogroup" aria-label={L("지역 목록", "Region list")}>
                {worldMatchesRegionQuery && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!effectiveCountry}
                    className={!effectiveCountry ? "filter-picker-card is-selected" : "filter-picker-card"}
                    onClick={() => {
                      handleCountryChange("");
                      setRegionModalOpen(false);
                    }}
                  >
                    <span className="filter-picker-badge" aria-hidden="true">
                      <Globe size={18} />
                    </span>
                    <strong className="filter-picker-label">{L("전 세계", "World")}</strong>
                    <small className="filter-picker-count">
                      {isKo
                        ? `${worldSpecies.length}종 · ${countryOptions.length}개국`
                        : `${worldSpecies.length} species · ${countryOptions.length} countries`}
                    </small>
                  </button>
                )}

                {visibleCountryOptions.map(opt => {
                  const selected = effectiveCountry === opt.code;
                  const flag = countryFlag(opt.code);
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={selected ? "filter-picker-card is-selected" : "filter-picker-card"}
                      onClick={() => {
                        handleCountryChange(opt.code);
                        setRegionModalOpen(false);
                      }}
                    >
                      <span className="filter-picker-badge" aria-hidden="true">
                        {flag || opt.code}
                      </span>
                      <strong className="filter-picker-label">{opt.label}</strong>
                      <small className="filter-picker-count">
                        {isKo ? `${opt.count}종` : `${opt.count} species`}
                      </small>
                    </button>
                  );
                })}

                {unvisitedCountryOptions.map(opt => {
                  const selected = effectiveCountry === opt.code;
                  const flag = countryFlag(opt.code);
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={selected ? "filter-picker-card is-unvisited is-selected" : "filter-picker-card is-unvisited"}
                      onClick={() => {
                        handleCountryChange(opt.code);
                        setRegionModalOpen(false);
                      }}
                    >
                      <span className="filter-picker-badge" aria-hidden="true">
                        {flag || opt.code}
                      </span>
                      <strong className="filter-picker-label">{opt.label}</strong>
                      <small className="filter-picker-count">{L("미방문", "Not visited")}</small>
                    </button>
                  );
                })}

                {regionQuery.trim() &&
                  visibleCountryOptions.length === 0 &&
                  unvisitedCountryOptions.length === 0 &&
                  !worldMatchesRegionQuery && (
                    <p className="map-family-empty">
                      {tab === "guide" && !guideRegions
                        ? L("지역 목록 불러오는 중…", "Loading regions…")
                        : L("일치하는 지역이 없습니다.", "No matching regions.")}
                    </p>
                  )}
              </div>
            </div>
          </>
        )}
      </dialog>

      {/* Year Picker Modal Dialog */}
      <dialog
        ref={yearDialogRef}
        className="filter-picker-dialog filter-picker-dialog-year"
        aria-label={L("연도 선택", "Select Year")}
        onClose={() => setYearModalOpen(false)}
        onClick={e => {
          if (e.target === e.currentTarget) setYearModalOpen(false);
        }}
      >
        {yearModalOpen && (
          <>
            <header className="map-family-dialog-head">
              <div className="min-w-0">
                <h2>{tab === "routes" ? L("연도 및 기간 선택", "Years and date range") : L("연도 선택", "Select Years")}</h2>
                <small>
                  {isKo
                    ? `현재: ${activeYearFullLabel} · ${tab === "routes" ? `체크리스트 ${filteredRouteChecklistsCount.toLocaleString()}개` : `${scopedSpecies.length}종`}`
                    : `Current: ${activeYearFullLabel} · ${tab === "routes" ? `${filteredRouteChecklistsCount.toLocaleString()} checklists` : `${scopedSpecies.length} species`}`}
                </small>
              </div>
              <button
                type="button"
                className="plain"
                aria-label={L("닫기", "Close")}
                onClick={() => setYearModalOpen(false)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="filter-picker-scroll">
              {tab === "routes" && (
                <div className="route-period-mode">
                  <button type="button" aria-pressed={!editingRange} onClick={() => setEditingRange(false)}>{L("연도 선택", "Years")}</button>
                  <button type="button" aria-pressed={editingRange} onClick={() => setEditingRange(true)}>{L("기간 설정", "Date range")}</button>
                </div>
              )}
              {choosingDates ? (
                <div className="route-period-inputs">
                  <label>{L("시작일", "Start date")}
                    <input type="date" required value={rangeDraft.start}
                      onChange={e => {
                        const start = e.target.value;
                        setRangeDraft({ start, end: start });
                      }} />
                  </label>
                  <label>{L("종료일", "End date")}
                    <input type="date" required min={rangeDraft.start || undefined} value={rangeDraft.end}
                      onChange={e => setRangeDraft({ ...rangeDraft, end: e.target.value })} />
                  </label>
                  <small role="status">{rangeDraft.start && rangeDraft.end && !validDates
                    ? L("종료일은 시작일과 같거나 늦어야 합니다.", "End date must be on or after the start date.")
                    : validDates && !draftCount
                      ? L("선택한 기간에 체크리스트가 없습니다.", "No checklists in this date range.")
                      : L("시작일과 종료일을 모두 포함합니다.", "Both dates are included.")}</small>
                </div>
              ) : (
                <div className="filter-picker-grid filter-picker-grid-year" role="group" aria-label={L("연도 목록 (복수 선택 가능)", "Year list (multi-select)")}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={!effectiveYear}
                    className={!effectiveYear ? "filter-picker-card is-selected" : "filter-picker-card"}
                    onClick={() => handleYearChange("")}
                  >
                    <span className="family-filter-check" aria-hidden="true">
                      {!effectiveYear && <Check size={11} strokeWidth={3} />}
                    </span>
                    <strong className="filter-picker-label">{L("전체 기간", "All Years")}</strong>
                    <small className="filter-picker-count">
                      {tab === "routes" ? yearOptions.reduce((total, [, n]) => total + n, 0) : isKo ? `${activeSpecies.length}종` : `${activeSpecies.length} species`}
                    </small>
                  </button>

                  {yearOptions.map(([y, cnt]) => {
                    const selected = selectedYearList.includes(y);
                    return (
                      <button
                        key={y}
                        type="button"
                        role="checkbox"
                        aria-checked={selected}
                        className={selected ? "filter-picker-card is-selected" : "filter-picker-card"}
                        onClick={() => toggleYearOption(y)}
                      >
                        <span className="family-filter-check" aria-hidden="true">
                          {selected && <Check size={11} strokeWidth={3} />}
                        </span>
                        <strong className="filter-picker-label">{isKo ? `${y}년` : y}</strong>
                        <small className="filter-picker-count">{tab === "routes" ? cnt : isKo ? `${cnt}종` : `${cnt} species`}</small>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <footer className="map-family-dialog-foot">
              <button
                type="button"
                className="primary"
                disabled={choosingDates && (!validDates || !draftCount)}
                onClick={() => {
                  if (tab === "routes") {
                    const nextRange = choosingDates ? rangeDraft : null;
                    setRouteRange(nextRange);
                    if (!fromPlanner) savePref("routes.dateRange", nextRange);
                  }
                  setYearModalOpen(false);
                }}
              >
                {isKo
                  ? `확인 (${tab === "routes" ? `${draftCount.toLocaleString()}개` : `${scopedSpecies.length}종`})`
                  : `Apply (${tab === "routes" ? draftCount.toLocaleString() : scopedSpecies.length})`}
              </button>
            </footer>
          </>
        )}
      </dialog>

      {/* Global App Settings Dialog (Gear icon) */}
      <dialog
        ref={appSettingsRef}
        className="app-settings-dialog"
        aria-label={L("전역 설정", "Settings")}
        onClose={() => setAppSettingsOpen(false)}
        onClick={e => {
          if (e.target === e.currentTarget) setAppSettingsOpen(false);
        }}
      >
        <header className="row app-settings-head">
          <h2>{L("설정", "Settings")}</h2>
          <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={() => setAppSettingsOpen(false)}>
            <X size={18} />
          </button>
        </header>

        <div className="app-settings-lang" role="group" aria-label={L("언어 선택", "Language")}>
          <span>{L("언어", "Language")}</span>
          <div className="settings-segmented-group">
            <button type="button" aria-pressed={lang === "ko"} onClick={() => setLang("ko")}>
              한국어
            </button>
            <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")}>
              English
            </button>
          </div>
        </div>

        <div className="app-settings-font" role="group" aria-label={L("글자 크기", "Font Size")}>
          <div className="app-settings-font-head">
            <label htmlFor="app-font-scale">{L("글자 크기", "Font Size")}</label>
            <output htmlFor="app-font-scale" className="app-settings-font-value">
              {fontScale}%
            </output>
          </div>
          <input
            id="app-font-scale"
            type="range"
            min={FONT_SCALE_MIN}
            max={FONT_SCALE_MAX}
            step={FONT_SCALE_STEP}
            value={fontScale}
            aria-valuetext={`${fontScale}%`}
            onChange={e => setFontScale(Number(e.target.value))}
          />
          <div className="app-settings-font-ticks" aria-hidden="true">
            {FONT_SCALE_STOPS.map(stop => (
              <button
                key={stop}
                type="button"
                tabIndex={-1}
                className={fontScale === stop ? "is-active" : undefined}
                onClick={() => setFontScale(stop)}
              >
                {stop}%
              </button>
            ))}
          </div>
        </div>

        {!fromPlanner && <div className="app-settings-actions">
          <button
            type="button"
            className="primary"
            disabled={uploading}
            onClick={() => csvPicker.current?.click()}
          >
            <Upload size={16} />
            {uploading ? L("읽는 중…", "Reading…") : L("파일 올리기", "Upload File")}
          </button>
          <button
            type="button"
            className="danger-ghost"
            onClick={() => {
              setAppSettingsOpen(false);
              onClear?.();
            }}
          >
            <Trash2 size={16} />
            {L("데이터 지우기", "Clear Data")}
          </button>
        </div>}

        <div className="app-settings-credits">
          <p>{L(
            "탭 진입과 경로 영상 생성·기기 저장·앱 공유 버튼 클릭 횟수를 날짜·접속 국가별로 집계합니다. 통계에는 사용자 식별자, IP 주소, 탐조 기록이나 사진을 저장하지 않습니다.",
            "We count tab visits and route video generation, download and app sharing clicks by day and country. These totals contain no user IDs, IP addresses, birding records or photos."
          )}</p>
          <p>
            {isKo ? "스티커: " : "Stickers: "}
            <a href="https://birdalbum.com/" target="_blank" rel="noopener noreferrer">
              Bird Album
            </a>{" "}
            /{" "}
            <a href="https://github.com/alchaincyf/huashu-bird-sticker" target="_blank" rel="noopener noreferrer">
              huashu-bird-sticker
            </a>{" "}
            (
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">
              CC BY 4.0
            </a>
            ){isKo ? " · 지도: Esri, " : " · Maps: Esri, "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
              OpenStreetMap contributors
            </a>
            {isKo ? " · 사진: Macaulay Library / Wikipedia / Wikimedia Commons" : " · Photos: Macaulay Library / Wikipedia / Wikimedia Commons"}
          </p>
          <p>
            {isKo
              ? "eBird / Cornell Lab과 무관한 비공식 도구이며, 업로드한 CSV는 브라우저에서만 처리되고 서버로 전송되지 않습니다."
              : "Unofficial tool not affiliated with eBird or the Cornell Lab. Uploaded CSV files are processed locally in your browser and never sent to a server."}
          </p>
          <p>{L("경로에서 체크리스트를 펼치면 Macaulay Library에서 썸네일을 불러옵니다. 사진을 선택하면 해당 미디어 번호로 LiferAtlas 서버를 통해 사진을 가져옵니다.",
            "Expanding a route checklist loads thumbnails from the Macaulay Library. LiferAtlas fetches the selected photo through its server using the media ID.")}</p>
        </div>
      </dialog>

      <dialog
        className="bird-preview"
        ref={preview}
        aria-label={image?.name}
        onClick={() => preview.current?.close()}
        onClose={() => expand(undefined)}
      >
        {image && (
          <button
            type="button"
            aria-label={image.sticker ? L("스티커 닫기", "Close sticker") : L("사진 닫기", "Close photo")}
          >
            <img src={image.src} alt={image.name} referrerPolicy="no-referrer" />
            {image.original && image.original !== image.src && (
              <img
                src={image.original}
                alt=""
                referrerPolicy="no-referrer"
                onLoad={e => {
                  e.currentTarget.style.opacity = "1";
                }}
                onError={e => {
                  e.currentTarget.hidden = true;
                }}
              />
            )}
          </button>
        )}
      </dialog>
    </>
  );
}
