import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CalendarDays,
  Check,
  ExternalLink,
  FileImage,
  Globe,
  List,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { FamilyFilter, familyKey } from "./family-filter";
import { BirdStickerPoster, loadStickerDict, type StickerDict, type StickerSpecies } from "./bird-stickers";
import { LifeListTimeline } from "./lifelist-timeline";
import {
  checklistUrl,
  EbirdIcon,
  formatObservationDate,
  GuidePhoto,
  GuideRangeMap,
  GuideSettingsIcon,
  GuideTraits,
  MerlinIcon,
  SpeciesStickerArt,
} from "./species-detail-parts";
import type { GbifMonthRange } from "../lib/gbif-range";
import { speciesKey, type LifeListEntry, type StoredLifeList } from "../lib/life-list";
import {
  buildNavHash,
  isNavTab,
  loadInitialNavState,
  loadPref,
  savePref,
  parseNavHash,
  saveNavPrefs,
  type NavState,
  type NavTab,
} from "../lib/prefs";
import { countryCodeOfSp, countryName } from "../lib/region-coords";
import type { FamilyInfo } from "../lib/species-lookup";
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
  lat?: number;
  lon?: number;
  order: number;
};

const hasHangul = (s: string) => /[가-힣]/.test(s.normalize("NFC"));

function countryFlag(code: string): string {
  const cc = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return "";
  return String.fromCodePoint(0x1f1e6 + cc.charCodeAt(0) - 65, 0x1f1e6 + cc.charCodeAt(1) - 65);
}

const MONTH_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const MONTH_SHORT_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function LifeListSummary({
  lifeList,
  fromPlanner,
  uploading,
  uploadError,
  onUploadFile,
  onClear,
}: {
  lifeList: StoredLifeList;
  fromPlanner?: boolean;
  uploading?: boolean;
  uploadError?: string;
  onUploadFile?: (file: File) => void;
  onClear?: () => void;
}) {
  const { lang, isKo, setLang, L } = useLang();
  const { fontScale, setFontScale } = useFontScale();
  const [initialNav] = useState<NavState>(() => loadInitialNavState());
  const [tab, setTab] = useState<NavTab>(initialNav.tab);
  const [tabSettingsOpen, setTabSettingsOpen] = useState(false);
  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
  const [regionModalOpen, setRegionModalOpen] = useState(false);
  const [regionQuery, setRegionQuery] = useState("");
  const [yearModalOpen, setYearModalOpen] = useState(false);
  const [mapFullscreen, setMapFullscreen] = useState(false);
  const [dictionary, setDictionary] = useState<typeof import("../lib/species-lookup")>();
  const [mobileApp, setMobileApp] = useState(false);
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState(initialNav.country);
  const [year, setYear] = useState(initialNav.year);
  const [stickerDict, setStickerDict] = useState<StickerDict | null>(null);
  const [listSettingsOpen, setListSettingsOpen] = useState(false);
  const [monthFilterEnabled, setMonthFilterEnabled] = useState(false);
  const [rangeStartMonth, setRangeStartMonth] = useState(1);
  const [rangeEndMonth, setRangeEndMonth] = useState(12);
  const [openListSpecies, setOpenListSpecies] = useState<string | null>(null);
  const [image, expand] = useState<{ name: string; src: string; original?: string; sticker?: boolean }>();
  const preview = useRef<HTMLDialogElement>(null);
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
    import("../lib/species-lookup").then(setDictionary).catch(() => {});
  }, []);

  useEffect(() => {
    setTabSettingsOpen(false);
    setOpenListSpecies(null);
    if (tab !== "map") setMapFullscreen(false);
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

    const worldSeen = new Map<string, SummarySpecies>();
    rawEntries.forEach((entry, idx) => {
      const candidate = toSummarySpecies(entry, idx);
      const prev = worldSeen.get(candidate.key);
      if (!prev || (candidate.date && (!prev.date || candidate.date < prev.date))) {
        worldSeen.set(candidate.key, candidate);
      }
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
      if (!prev || (candidate.date && (!prev.date || candidate.date < prev.date))) {
        map.set(candidate.key, candidate);
      }
    };

    for (const s of worldList) addCountryCandidate({ ...s, observationCount: s.countryObservationCount });
    (lifeList.countryEntries ?? []).forEach((entry, idx) => {
      addCountryCandidate(toSummarySpecies(entry, idx));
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

  const effectiveCountry = country && countrySpeciesMap.has(country) ? country : "";

  const activeSpecies = useMemo(
    () => (effectiveCountry ? (countrySpeciesMap.get(effectiveCountry) ?? []) : worldSpecies),
    [effectiveCountry, countrySpeciesMap, worldSpecies],
  );

  const yearOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of activeSpecies) {
      const y = s.date?.slice(0, 4);
      if (y) counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [activeSpecies]);

  const effectiveYear = year && yearOptions.some(([y]) => y === year) ? year : "";

  const navigate = useCallback(
    (patch: Partial<NavState>, mode: "push" | "replace" = "push") => {
      const prev = navRef.current;
      const nextTab = patch.tab ?? prev.tab;
      const rawCountry = patch.country !== undefined ? patch.country : prev.country;
      const nextCountry = rawCountry && countrySpeciesMap.has(rawCountry) ? rawCountry : "";
      let nextYear = patch.year !== undefined ? patch.year : prev.year;
      if (nextYear) {
        const pool = nextCountry ? (countrySpeciesMap.get(nextCountry) ?? []) : worldSpecies;
        if (!pool.some(s => s.date?.slice(0, 4) === nextYear)) nextYear = "";
      }
      if (nextTab === prev.tab && nextCountry === prev.country && nextYear === prev.year) {
        return;
      }
      const next: NavState = { tab: nextTab, country: nextCountry, year: nextYear };
      navRef.current = next;
      setTab(next.tab);
      setCountry(next.country);
      setYear(next.year);
      if (!fromPlanner) saveNavPrefs(next);
      try {
        const hash = buildNavHash(next);
        if (mode === "push") window.history.pushState(next, "", hash);
        else window.history.replaceState(next, "", hash);
      } catch {}
    },
    [countrySpeciesMap, worldSpecies],
  );

  const handleTabChange = useCallback((nextTab: NavTab) => navigate({ tab: nextTab }), [navigate]);
  const handleCountryChange = useCallback((nextCountry: string) => navigate({ country: nextCountry }), [navigate]);
  const handleYearChange = useCallback((nextYear: string) => navigate({ year: nextYear }), [navigate]);

  useEffect(() => {
    const initial: NavState = {
      tab: initialNav.tab,
      country: effectiveCountry,
      year: effectiveYear,
    };
    navRef.current = initial;
    if (country !== initial.country) setCountry(initial.country);
    if (year !== initial.year) setYear(initial.year);
    if (!fromPlanner) saveNavPrefs(initial);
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
      navRef.current = next;
      setTab(next.tab);
      setCountry(next.country);
      setYear(next.year);
      setTabSettingsOpen(false);
      setMapFullscreen(false);
      setAppSettingsOpen(false);
      if (preview.current?.open) preview.current.close();
      expand(undefined);
      if (!fromPlanner) saveNavPrefs(next);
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
    return activeSpecies.filter(s => s.date?.slice(0, 4) === effectiveYear);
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
  const listSentinelRef = useRef<HTMLDivElement>(null);
  const birdListRef = useRef<HTMLDivElement>(null);
  const activeListRowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setListLimit(120);
  }, [effectiveCountry, effectiveYear, selectedFamilies, query, lifeList.updatedAt, lifeList.sourceName]);

  useEffect(() => {
    setOpenListSpecies(null);
  }, [effectiveCountry, effectiveYear, selectedFamilies]);

  useLayoutEffect(() => {
    const scroller = birdListRef.current;
    const row = openListSpecies ? activeListRowRef.current : null;
    if (!scroller || !row) return;
    const target = Math.max(0, scroller.scrollTop + row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop);
    const extraSpace = Math.max(0, Math.ceil(target + scroller.clientHeight - scroller.scrollHeight));
    if (extraSpace) scroller.style.setProperty("--list-scroll-space", `${extraSpace}px`);
    scroller.scrollTop = target;
    return () => { scroller.style.removeProperty("--list-scroll-space"); };
  }, [openListSpecies, listSettingsOpen]);

  const activeMonthRange: GbifMonthRange | null = monthFilterEnabled
    ? { start: rangeStartMonth, end: rangeEndMonth }
    : null;
  const formatMonthLabel = (m: number) => (isKo ? `${m}월` : MONTH_SHORT_EN[m - 1]);
  const monthBadgeLabel = rangeStartMonth === rangeEndMonth
    ? formatMonthLabel(rangeStartMonth)
    : (isKo ? `${rangeStartMonth}~${rangeEndMonth}월` : `${MONTH_SHORT_EN[rangeStartMonth - 1]}–${MONTH_SHORT_EN[rangeEndMonth - 1]}`);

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
    : L("전세계", "World");

  const visibleCountryOptions = useMemo(() => {
    const q = regionQuery.trim().toLowerCase();
    if (!q) return countryOptions;
    return countryOptions.filter(
      o => o.label.toLowerCase().includes(q) || o.code.toLowerCase().includes(q),
    );
  }, [countryOptions, regionQuery]);

  const filterLabel = [activeCountryLabel, effectiveYear ? (isKo ? `${effectiveYear}년` : effectiveYear) : ""]
    .filter(Boolean)
    .join(" · ");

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

      <section className="lifelist-summary-section">
        {tab !== "guide" && <div className="toolbar">
          <div className="toolbar-global-filters" role="region" aria-label={L("지역·연도·과 필터", "Region, year and family filters")}>
            {countryOptions.length > 0 && (
              <button
                type="button"
                className="toolbar-filter-btn toolbar-filter-country"
                aria-label={L("지역 선택", "Select region")}
                aria-expanded={regionModalOpen}
                data-filtered={effectiveCountry ? "true" : undefined}
                title={`${L("지역", "Region")}: ${activeCountryLabel}`}
                onClick={() => setRegionModalOpen(true)}
              >
                <span>{activeCountryLabel}</span>
              </button>
            )}
            {yearOptions.length > 0 && (
              <button
                type="button"
                className="toolbar-filter-btn toolbar-filter-year"
                aria-label={L("연도 선택", "Select year")}
                aria-expanded={yearModalOpen}
                data-filtered={effectiveYear ? "true" : undefined}
                title={`${L("연도", "Year")}: ${effectiveYear || L("전체", "All")}`}
                onClick={() => setYearModalOpen(true)}
              >
                <span className="year-label-full">
                  {effectiveYear || L("전체", "All")}
                </span>
                <span className="year-label-short">{effectiveYear || L("전체", "All")}</span>
              </button>
            )}
            <FamilyFilter rows={yearSpecies} selectedFamilies={selectedFamilies}
              setSelectedFamilies={setSelectedFamilies} count={scopedSpecies.length} />
          </div>

          <div className="toolbar-right-actions">
            <span className="toolbar-species-count" aria-live="polite">
              <strong>{scopedSpecies.length}</strong>
              {isKo ? "종" : ""}
            </span>
            {/* Per-tab settings toggle (Desktop: collapsible settings strip, Mobile: bottom-half live dock) */}
            {tab !== "list" && (
              <button
                type="button"
                className="tab-settings-btn"
                aria-label={L("탭 설정", "View settings")}
                title={L("탭 설정", "View settings")}
                aria-expanded={tabSettingsOpen}
                aria-pressed={tabSettingsOpen}
                onClick={() => setTabSettingsOpen(v => !v)}
              >
                <SlidersHorizontal size={15} />
                <span>{L("설정", "Options")}</span>
              </button>
            )}

            {/* Mobile map fullscreen icon (only on map tab) */}
            {tab === "map" && (
              <button
                type="button"
                className="tab-icon-btn mobile-only-btn"
                aria-label={mapFullscreen ? L("전체 화면 닫기", "Exit fullscreen") : L("전체 화면", "Fullscreen")}
                title={mapFullscreen ? L("전체 화면 닫기", "Exit fullscreen") : L("전체 화면", "Fullscreen")}
                aria-pressed={mapFullscreen}
                onClick={() => setMapFullscreen(v => !v)}
              >
                {mapFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
            )}

          </div>
        </div>}

        {tab === "map" ? (
          <Suspense fallback={<p className="sticker-loading">{L("지도 준비 중…", "Loading map…")}</p>}>
            <LifeListMap
              items={scopedSpecies}
              country={effectiveCountry}
              year={effectiveYear}
              mobileApp={mobileApp}
              settingsOpen={tabSettingsOpen}
              onToggleSettings={() => setTabSettingsOpen(v => !v)}
              onCloseSettings={() => setTabSettingsOpen(false)}
              fullscreen={mapFullscreen}
              onFullscreenChange={setMapFullscreen}
            />
          </Suspense>
        ) : tab === "timeline" ? (
          <LifeListTimeline
            items={scopedSpecies}
            selectedYear={effectiveYear}
            weekStart={0}
            mobileApp={mobileApp}
            settingsOpen={tabSettingsOpen}
            onCloseSettings={() => setTabSettingsOpen(false)}
          />
        ) : tab === "guide" ? (
          <Suspense fallback={<p className="sticker-loading">{L("도감 준비 중…", "Loading field guide…")}</p>}>
            <LifeListGuide items={activeSpecies} worldwideItems={worldSpecies} country={effectiveCountry}
              mobileApp={mobileApp} expandPhoto={expand}
              onOpenRegion={countryOptions.length > 0 ? () => setRegionModalOpen(true) : undefined}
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
                settingsOpen={tabSettingsOpen}
                onCloseSettings={() => setTabSettingsOpen(false)}
              />
            )}
          </div>
        ) : (
          <div className="bird-panel" data-species-open={openListSpecies ? "true" : undefined}>
            <div className="list-content-header">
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
              {monthFilterEnabled && (
                <button
                  type="button"
                  className="list-month-badge"
                  aria-label={L(`분포 시기 ${monthBadgeLabel}, 설정 열기`, `Range period ${monthBadgeLabel}, open settings`)}
                  onClick={() => setListSettingsOpen(v => !v)}
                >
                  {monthBadgeLabel}
                </button>
              )}
              <button
                type="button"
                className="guide-settings-trigger"
                aria-label={L("목록 설정", "List settings")}
                title={L("목록 설정", "List settings")}
                aria-expanded={listSettingsOpen}
                aria-pressed={listSettingsOpen}
                onClick={() => setListSettingsOpen(v => !v)}
              >
                <GuideSettingsIcon />
              </button>
            </div>

            {listSettingsOpen && (
              <div className="list-settings-bar" role="group" aria-label={L("목록 설정", "List settings")}>
                <label className="guide-settings-option">
                  <input
                    type="checkbox"
                    checked={monthFilterEnabled}
                    onChange={e => setMonthFilterEnabled(e.target.checked)}
                  />
                  <span>{L("분포 시기", "Range period")}</span>
                </label>
                <div className="list-month-range">
                  <select
                    className="list-month-select"
                    aria-label={L("시작 월", "Start month")}
                    value={rangeStartMonth}
                    onChange={e => {
                      setRangeStartMonth(Number(e.target.value));
                      setMonthFilterEnabled(true);
                    }}
                  >
                    {MONTH_NUMBERS.map(m => (
                      <option key={m} value={m}>{formatMonthLabel(m)}</option>
                    ))}
                  </select>
                  <span className="list-month-tilde" aria-hidden="true">~</span>
                  <select
                    className="list-month-select"
                    aria-label={L("종료 월", "End month")}
                    value={rangeEndMonth}
                    onChange={e => {
                      setRangeEndMonth(Number(e.target.value));
                      setMonthFilterEnabled(true);
                    }}
                  >
                    {MONTH_NUMBERS.map(m => (
                      <option key={m} value={m}>{formatMonthLabel(m)}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {term && (
              <p className="guide-match-count" role="status">
                {isKo ? `검색 결과 ${taxonomicResults.length}종` : `${taxonomicResults.length} results`}
              </p>
            )}

            <div ref={birdListRef} className="bird-list">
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
                      const expanded = openListSpecies === row.key;
                      if (expanded) {
                        const firstYear = row.date?.match(/^(\d{4})-/)?.[1];
                        const place = row.loc || row.countryLabel;
                        const locationUrl = row.locId && /^L[0-9]+$/i.test(row.locId)
                          ? "https://ebird.org/hotspot/" + row.locId : undefined;
                        const firstChecklist = checklistUrl(row.subId);
                        const detailId = `list-detail-${row.key}`;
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
                          <div ref={activeListRowRef} className="bird-row" key={row.key} data-expanded="true">
                            <div className="guide-species list-species-detail" data-seen="true" data-expanded="true">
                              <div className="guide-species-card">
                                <button
                                  type="button"
                                  className="guide-species-art guide-species-button"
                                  aria-label={L(`${row.displayName} 닫기`, `Close ${row.displayName}`)}
                                  aria-expanded={true}
                                  aria-controls={detailId}
                                  onClick={() => setOpenListSpecies(null)}
                                >
                                  <SpeciesStickerArt dict={stickerDict} code={row.code} />
                                </button>
                              </div>
                              <div id={detailId} className="guide-observation">
                                <div className="guide-observation-heading">
                                  <div className="guide-observation-name">{names}</div>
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
                                <dl>
                                  <div className="guide-observation-date">
                                    <dt>{L("관찰 일자 :", "Observation date:")}</dt>
                                    <dd>
                                      {firstChecklist ? (
                                        <a className="guide-observation-link" href={firstChecklist} target="_blank" rel="noopener noreferrer">
                                          <span>{formatObservationDate(row.date, lang, L("기록 없음", "Unavailable"))}</span>
                                          <ExternalLink size={13} aria-hidden="true" />
                                        </a>
                                      ) : formatObservationDate(row.date, lang, L("기록 없음", "Unavailable"))}
                                    </dd>
                                  </div>
                                  <div className="guide-observation-location">
                                    <dt>{L("관찰 장소 :", "Location:")}</dt>
                                    <dd title={place}>
                                      {place && locationUrl ? (
                                        <a className="guide-observation-link" href={locationUrl} target="_blank" rel="noopener noreferrer">
                                          <span>{place}</span>
                                          <ExternalLink size={13} aria-hidden="true" />
                                        </a>
                                      ) : place || L("기록 없음", "Unavailable")}
                                    </dd>
                                  </div>
                                </dl>
                              </div>
                              <div className="guide-reference-row">
                                <GuidePhoto
                                  name={row.displayName}
                                  english={row.english || row.rawName}
                                  scientific={row.scientific}
                                  expandPhoto={expand}
                                />
                                <div className="guide-observation guide-reference-details">
                                  <GuideTraits code={row.code} />
                                  {row.url && (
                                    <a
                                      className="guide-species-brand-link"
                                      href={row.url}
                                      target={mobileApp ? undefined : "_blank"}
                                      rel="noopener noreferrer"
                                      aria-label={mobileApp ? L("멀린 종 페이지", "Merlin species page") : L("eBird 종 페이지", "eBird species page")}
                                      title={mobileApp ? L("멀린 종 페이지", "Merlin species page") : L("eBird 종 페이지", "eBird species page")}
                                    >
                                      {mobileApp ? <MerlinIcon /> : <EbirdIcon />}
                                    </a>
                                  )}
                                </div>
                              </div>
                              <GuideRangeMap
                                name={row.displayName}
                                scientific={row.scientific}
                                monthRange={activeMonthRange}
                              />
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div className="bird-row" key={row.key}>
                          <div
                            className="species-name list-species-summary"
                            role="button"
                            tabIndex={0}
                            aria-expanded={false}
                            onClick={() => setOpenListSpecies(row.key)}
                            onKeyDown={e => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setOpenListSpecies(row.key);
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
        )}
      </section>

      <div className="summary-bottom-nav">
        <div className="summary-tabs" role="tablist" aria-label={L("보기 방식", "View mode")}>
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
          <button type="button" role="tab" aria-label={L("타임라인", "Timeline")} aria-selected={tab === "timeline"} aria-pressed={tab === "timeline"} onClick={() => handleTabChange("timeline")}>
            <CalendarDays size={15} />
            <span>{L("타임라인", "Timeline")}</span>
          </button>
        </div>
        <button
          type="button"
          className="summary-app-settings"
          aria-label={L("전역 설정", "Settings")}
          title={L("전역 설정", "Settings")}
          aria-expanded={appSettingsOpen}
          onClick={() => setAppSettingsOpen(true)}
        >
          <Settings size={16} />
          <span>{L("설정", "Settings")}</span>
        </button>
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
                  {isKo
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

            {countryOptions.length > 6 && (
              <div className="filter-picker-search">
                <input
                  type="search"
                  aria-label={L("지역 검색", "Search region")}
                  placeholder={L("국가 이름 또는 코드 검색", "Search country name or code")}
                  value={regionQuery}
                  onChange={e => setRegionQuery(e.target.value)}
                />
              </div>
            )}

            <div className="filter-picker-scroll">
              <div className="filter-picker-grid" role="radiogroup" aria-label={L("지역 목록", "Region list")}>
                {(!regionQuery.trim() ||
                  "전세계".includes(regionQuery.trim()) ||
                  "world".includes(regionQuery.trim().toLowerCase())) && (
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
                    <span className="filter-picker-check" aria-hidden="true">
                      {!effectiveCountry && <Check size={11} strokeWidth={3} />}
                    </span>
                    <span className="filter-picker-badge" aria-hidden="true">
                      <Globe size={18} />
                    </span>
                    <strong className="filter-picker-label">{L("전세계", "World")}</strong>
                    <small className="filter-picker-count">
                      {isKo
                        ? `${worldSpecies.length}종 · ${countryOptions.length}개국`
                        : `${worldSpecies.length} sp. · ${countryOptions.length} countries`}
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
                      <span className="filter-picker-check" aria-hidden="true">
                        {selected && <Check size={11} strokeWidth={3} />}
                      </span>
                      <span className="filter-picker-badge" aria-hidden="true">
                        {flag || opt.code}
                      </span>
                      <strong className="filter-picker-label">{opt.label}</strong>
                      <small className="filter-picker-count">
                        {isKo ? `${opt.count}종` : `${opt.count} sp.`}
                      </small>
                    </button>
                  );
                })}

                {regionQuery.trim() &&
                  visibleCountryOptions.length === 0 &&
                  !"전세계".includes(regionQuery.trim()) &&
                  !"world".includes(regionQuery.trim().toLowerCase()) && (
                    <p className="map-family-empty">{L("일치하는 지역이 없습니다.", "No matching regions.")}</p>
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
                <h2>{L("연도 선택", "Select Year")}</h2>
                <small>
                  {isKo
                    ? `현재: ${effectiveYear ? `${effectiveYear}년` : "전체 기간"} · ${scopedSpecies.length}종`
                    : `Current: ${effectiveYear || "All Years"} · ${scopedSpecies.length} species`}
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
              <div className="filter-picker-grid filter-picker-grid-year" role="radiogroup" aria-label={L("연도 목록", "Year list")}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!effectiveYear}
                  className={!effectiveYear ? "filter-picker-card is-selected" : "filter-picker-card"}
                  onClick={() => {
                    handleYearChange("");
                    setYearModalOpen(false);
                  }}
                >
                  <span className="filter-picker-check" aria-hidden="true">
                    {!effectiveYear && <Check size={11} strokeWidth={3} />}
                  </span>
                  <strong className="filter-picker-label">{L("전체 기간", "All Years")}</strong>
                  <small className="filter-picker-count">
                    {isKo ? `${activeSpecies.length}종` : `${activeSpecies.length} sp.`}
                  </small>
                </button>

                {yearOptions.map(([y, cnt]) => {
                  const selected = effectiveYear === y;
                  return (
                    <button
                      key={y}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={selected ? "filter-picker-card is-selected" : "filter-picker-card"}
                      onClick={() => {
                        handleYearChange(y);
                        setYearModalOpen(false);
                      }}
                    >
                      <span className="filter-picker-check" aria-hidden="true">
                        {selected && <Check size={11} strokeWidth={3} />}
                      </span>
                      <strong className="filter-picker-label">{isKo ? `${y}년` : y}</strong>
                      <small className="filter-picker-count">{isKo ? `${cnt}종` : `${cnt} sp.`}</small>
                    </button>
                  );
                })}
              </div>
            </div>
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
            {isKo ? " · 사진: Wikipedia / Wikimedia Commons" : " · Photos: Wikipedia / Wikimedia Commons"}
          </p>
          <p>
            {isKo
              ? "eBird / Cornell Lab과 무관한 비공식 도구이며, 업로드한 CSV는 브라우저에서만 처리되고 서버로 전송되지 않습니다."
              : "Unofficial tool not affiliated with eBird or the Cornell Lab. Uploaded CSV files are processed locally in your browser and never sent to a server."}
          </p>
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
