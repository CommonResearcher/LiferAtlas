import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ExternalLink,
  FileImage,
  List,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Settings,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { BirdThumb } from "./bird-board";
import { BirdStickerPoster, BirdStickerThumb, type StickerSpecies } from "./bird-stickers";
import { LifeListTimeline } from "./lifelist-timeline";
import { speciesKey, type LifeListEntry, type StoredLifeList } from "../lib/life-list";
import {
  buildNavHash,
  isNavTab,
  loadInitialNavState,
  parseNavHash,
  saveNavPrefs,
  type NavState,
  type NavTab,
} from "../lib/prefs";
import { countryCodeOfSp, countryName } from "../lib/region-coords";
import type { FamilyInfo } from "../lib/species-lookup";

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

function SpeciesMedia({ name, children }: { name: string; children: [React.ReactNode, React.ReactNode] }) {
  const [photo, setPhoto] = useState(false);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const suppress = useRef(false);
  const label = name + (photo ? " 스티커 보기" : " 사진 보기");
  return (
    <div
      className="species-images"
      data-photo={photo}
      onDragStart={e => e.preventDefault()}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        suppress.current = false;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
      onPointerUp={e => {
        const origin = start.current;
        if (!origin || origin.id !== e.pointerId) return;
        start.current = null;
        const dx = Math.abs(e.clientX - origin.x);
        const dy = Math.abs(e.clientY - origin.y);
        if (dx > dy && dx >= Math.min(28, e.currentTarget.clientWidth * 0.28)) {
          suppress.current = true;
          setPhoto(e.clientX < origin.x);
        }
      }}
      onClickCapture={e => {
        if (suppress.current && e.detail) {
          e.preventDefault();
          e.stopPropagation();
        }
        suppress.current = false;
      }}
    >
      <div className="species-slides">
        <div inert={photo}>{children[0]}</div>
        <div inert={!photo}>{photo && children[1]}</div>
      </div>
      <button
        type="button"
        className="species-dots"
        aria-label={label}
        title={label}
        onClick={() => setPhoto(v => !v)}
      >
        <span />
        <span />
      </button>
    </div>
  );
}

export function LifeListSummary({
  lifeList,
  uploading,
  uploadError,
  onUploadFile,
  onClear,
}: {
  lifeList: StoredLifeList;
  uploading: boolean;
  uploadError: string;
  onUploadFile: (file: File) => void;
  onClear: () => void;
}) {
  const [initialNav] = useState<NavState>(() => loadInitialNavState());
  const [tab, setTab] = useState<NavTab>(initialNav.tab);
  const [tabSettingsOpen, setTabSettingsOpen] = useState(false);
  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
  const [mapFullscreen, setMapFullscreen] = useState(false);
  const [dictionary, setDictionary] = useState<typeof import("../lib/species-lookup")>();
  const [mobileApp, setMobileApp] = useState(false);
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState(initialNav.country);
  const [year, setYear] = useState(initialNav.year);
  const [image, expand] = useState<{ name: string; src: string; original?: string; sticker?: boolean }>();
  const preview = useRef<HTMLDialogElement>(null);
  const appSettingsRef = useRef<HTMLDialogElement>(null);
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
    if (tab !== "map") setMapFullscreen(false);
  }, [tab]);

  useLayoutEffect(() => {
    if (image) preview.current?.showModal();
  }, [image]);

  useEffect(() => {
    const el = appSettingsRef.current;
    if (!el) return;
    if (appSettingsOpen && !el.open) el.showModal();
    else if (!appSettingsOpen && el.open) el.close();
  }, [appSettingsOpen]);

  const toSummarySpecies = useMemo(() => {
    return (entry: LifeListEntry, idx: number): SummarySpecies => {
      const info = dictionary?.lookup(entry.name || entry.sci, undefined, entry.sci || undefined);
      const code = info?.code;
      const key = code ? `code:${code}` : `raw:${speciesKey(entry.sci || entry.name)}`;
      const cc = countryCodeOfSp(entry.sp);
      const cLabel = cc ? countryName(cc) : undefined;
      const preferredInput = entry.name || entry.sci;
      const displayName = hasHangul(preferredInput)
        ? preferredInput
        : (info?.korean ?? info?.english ?? preferredInput);
      const scientific = entry.sci || info?.scientific;
      const subEnglish = hasHangul(displayName)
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
  }, [dictionary, mobileApp]);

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

    for (const s of worldList) addCountryCandidate(s);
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
      list.push({ code, label: arr[0]?.countryLabel || countryName(code), count: arr.length });
    }
    return list.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ko"));
  }, [countrySpeciesMap]);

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
      saveNavPrefs(next);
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
    saveNavPrefs(initial);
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
            : { tab: "list", country: "", year: "" };
      navRef.current = next;
      setTab(next.tab);
      setCountry(next.country);
      setYear(next.year);
      setTabSettingsOpen(false);
      setMapFullscreen(false);
      setAppSettingsOpen(false);
      if (preview.current?.open) preview.current.close();
      expand(undefined);
      saveNavPrefs(next);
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
  const filtered = useMemo(() => {
    return activeSpecies.filter(s => {
      if (effectiveYear && s.date?.slice(0, 4) !== effectiveYear) return false;
      if (!term) return true;
      return [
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
      ].some(v => v && speciesKey(v).includes(term));
    });
  }, [activeSpecies, effectiveYear, term]);

  const taxonomicResults = useMemo(() => {
    return [...filtered].sort((a, b) => {
      const ao = a.taxonOrder ?? Number.POSITIVE_INFINITY;
      const bo = b.taxonOrder ?? Number.POSITIVE_INFINITY;
      return ao !== bo ? ao - bo : a.displayName.localeCompare(b.displayName, "ko");
    });
  }, [filtered]);

  const [listLimit, setListLimit] = useState(120);
  const listSentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setListLimit(120);
  }, [effectiveCountry, effectiveYear, query, lifeList.updatedAt, lifeList.sourceName]);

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
          korean: fam ? (fam.korean || undefined) : "기타 · 미분류",
          english: fam?.english || undefined,
          scientific: fam?.scientific || undefined,
          rows: [row],
        });
      }
    }
    return groups;
  }, [visibleListRows]);

  const stickerItems = useMemo<StickerSpecies[]>(() => {
    return taxonomicResults.map(row => ({
      key: row.key,
      name: row.displayName,
      code: row.code,
      english: row.subEnglish,
      scientific: row.scientific,
      url: row.url,
      spotsLabel: [row.date, row.countryLabel, row.loc].filter(Boolean).join(" · "),
    }));
  }, [taxonomicResults]);

  const periodSummary =
    yearOptions.length > 1
      ? `${yearOptions.at(-1)![0]} – ${yearOptions[0][0]}`
      : yearOptions.length === 1
        ? `${yearOptions[0][0]}년`
        : new Date(lifeList.updatedAt).toLocaleDateString("ko-KR");

  const activeCountryLabel = effectiveCountry
    ? (countryOptions.find(c => c.code === effectiveCountry)?.label ?? countryName(effectiveCountry))
    : "전세계";

  const filterLabel = [activeCountryLabel, effectiveYear ? `${effectiveYear}년` : ""].filter(Boolean).join(" · ");

  return (
    <>
      <input
        hidden
        ref={csvPicker}
        type="file"
        accept=".csv,.zip,text/csv,application/zip,application/x-zip-compressed"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) {
            setAppSettingsOpen(false);
            onUploadFile(file);
          }
        }}
      />

      {uploadError && (
        <p role="alert" className="upload-error-bar">
          {uploadError}
        </p>
      )}

      {!lifeList.isFullExport && (
        <div className="summary-tip-bar" role="note">
          <span>
            <strong>MyEBirdData.csv</strong>를 올리면 정확한 GPS 좌표와 국가별 최초 관찰 기준이 모두 활성화됩니다.
          </span>
        </div>
      )}

      <section className="lifelist-summary-section">
        <div className="toolbar">
          <div className="zoom summary-tabs" role="tablist" aria-label="보기 방식">
            <button type="button" role="tab" aria-selected={tab === "list"} aria-pressed={tab === "list"} onClick={() => handleTabChange("list")}>
              <List size={15} />
              <span>목록</span>
            </button>
            <button type="button" role="tab" aria-selected={tab === "stickers"} aria-pressed={tab === "stickers"} onClick={() => handleTabChange("stickers")}>
              <FileImage size={15} />
              <span>포스터</span>
            </button>
            <button type="button" role="tab" aria-selected={tab === "map"} aria-pressed={tab === "map"} onClick={() => handleTabChange("map")}>
              <MapIcon size={15} />
              <span>지도</span>
            </button>
            <button type="button" role="tab" aria-selected={tab === "timeline"} aria-pressed={tab === "timeline"} onClick={() => handleTabChange("timeline")}>
              <CalendarDays size={15} />
              <span>타임라인</span>
            </button>
          </div>

          <div className="toolbar-right-actions">
            {/* Mobile per-tab settings icon (sliders) */}
            <button
              type="button"
              className="tab-icon-btn mobile-only-btn"
              aria-label="탭 설정"
              title="탭 설정"
              aria-expanded={tabSettingsOpen}
              aria-pressed={tabSettingsOpen}
              onClick={() => setTabSettingsOpen(v => !v)}
            >
              <SlidersHorizontal size={16} />
            </button>

            {/* Mobile map fullscreen icon (only on map tab) */}
            {tab === "map" && (
              <button
                type="button"
                className="tab-icon-btn mobile-only-btn"
                aria-label={mapFullscreen ? "전체 화면 닫기" : "전체 화면"}
                title={mapFullscreen ? "전체 화면 닫기" : "전체 화면"}
                aria-pressed={mapFullscreen}
                onClick={() => setMapFullscreen(v => !v)}
              >
                {mapFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
            )}

            {/* Global app settings (gear icon: upload file, clear data, credits) */}
            <button
              type="button"
              className="tab-icon-btn app-settings-btn"
              aria-label="설정"
              title="설정"
              aria-expanded={appSettingsOpen}
              onClick={() => setAppSettingsOpen(true)}
            >
              <Settings size={16} />
            </button>
          </div>
        </div>

        {tab === "map" ? (
          <Suspense fallback={<p className="sticker-loading">지도 준비 중…</p>}>
            <LifeListMap
              items={activeSpecies}
              worldTotal={worldSpecies.length}
              country={effectiveCountry}
              onCountryChange={handleCountryChange}
              countryOptions={countryOptions}
              year={effectiveYear}
              onYearChange={handleYearChange}
              yearOptions={yearOptions}
              mobileApp={mobileApp}
              mobileSettingsOpen={tabSettingsOpen}
              onToggleMobileSettings={() => setTabSettingsOpen(v => !v)}
              onCloseMobileSettings={() => setTabSettingsOpen(false)}
              fullscreen={mapFullscreen}
              onFullscreenChange={setMapFullscreen}
            />
          </Suspense>
        ) : tab === "timeline" ? (
          <LifeListTimeline
            items={activeSpecies}
            worldTotal={worldSpecies.length}
            country={effectiveCountry}
            onCountryChange={handleCountryChange}
            countryOptions={countryOptions}
            weekStart={0}
            mobileApp={mobileApp}
            mobileSettingsOpen={tabSettingsOpen}
            onCloseMobileSettings={() => setTabSettingsOpen(false)}
          />
        ) : tab === "stickers" ? (
          <div className="bird-panel">
            <div className="bird-tools bird-tools-desktop">
              {countryOptions.length > 0 && (
                <select className="bird-tools-country" aria-label="국가" value={effectiveCountry} onChange={e => handleCountryChange(e.target.value)}>
                  <option value="">전세계 · {countryOptions.length}개국</option>
                  {countryOptions.map(o => (
                    <option key={o.code} value={o.code}>
                      {o.label} · {o.count}종
                    </option>
                  ))}
                </select>
              )}
              {yearOptions.length > 0 && (
                <select className="bird-tools-year" aria-label="연도" value={effectiveYear} onChange={e => handleYearChange(e.target.value)}>
                  <option value="">모든 연도</option>
                  {yearOptions.map(([y, cnt]) => (
                    <option key={y} value={y}>
                      {y}년 · {cnt}종
                    </option>
                  ))}
                </select>
              )}
            </div>

            {!filtered.length ? (
              <div className="bird-list">
                <p>조건에 맞는 관찰 종이 없습니다.</p>
              </div>
            ) : (
              <BirdStickerPoster
                items={stickerItems}
                title="LiferAtlas"
                period={effectiveYear ? "" : periodSummary}
                filterLabel={filterLabel}
                mobileApp={mobileApp}
                centerSubtitle="L I F E  L I S T"
                country={effectiveCountry}
                onCountryChange={handleCountryChange}
                countryOptions={countryOptions}
                year={effectiveYear}
                onYearChange={handleYearChange}
                yearOptions={yearOptions}
                mobileSettingsOpen={tabSettingsOpen}
                onCloseMobileSettings={() => setTabSettingsOpen(false)}
              />
            )}
          </div>
        ) : (
          <div className="bird-panel">
            <div className="bird-tools bird-tools-desktop">
              <input
                className="bird-tools-search"
                aria-label="종 검색"
                type="search"
                placeholder="종명, 과명, 국가, 장소 검색"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
              {countryOptions.length > 0 && (
                <select className="bird-tools-country" aria-label="국가" value={effectiveCountry} onChange={e => handleCountryChange(e.target.value)}>
                  <option value="">전세계 · {countryOptions.length}개국</option>
                  {countryOptions.map(o => (
                    <option key={o.code} value={o.code}>
                      {o.label} · {o.count}종
                    </option>
                  ))}
                </select>
              )}
              {yearOptions.length > 0 && (
                <select className="bird-tools-year" aria-label="연도" value={effectiveYear} onChange={e => handleYearChange(e.target.value)}>
                  <option value="">모든 연도</option>
                  {yearOptions.map(([y, cnt]) => (
                    <option key={y} value={y}>
                      {y}년 · {cnt}종
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="bird-list">
              {!filtered.length ? (
                <p>조건에 맞는 관찰 종이 없습니다.</p>
              ) : (
                familyGroups.map(group => (
                  <div className="family-group" key={group.key}>
                    {dictionary && (
                      <div className="family-header">
                        <span className="family-title">
                          <strong>{group.korean || group.english || group.scientific || "기타 · 미분류"}</strong>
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
                        <span className="family-count">{group.rows.length}종</span>
                      </div>
                    )}
                    {group.rows.map(row => (
                      <div className="bird-row" key={row.key}>
                        <div className="species-name">
                          <SpeciesMedia name={row.displayName}>
                            <BirdStickerThumb
                              code={row.code}
                              name={row.displayName}
                              expand={src => expand({ name: row.displayName, src, sticker: true })}
                            />
                            <BirdThumb
                              expand={expand}
                              name={row.displayName}
                              scientific={row.scientific}
                              english={row.english}
                            />
                          </SpeciesMedia>
                          <div className="species-body">
                            <div className="species-main">
                              <strong>
                                {row.url ? (
                                  <a
                                    href={row.url}
                                    target={mobileApp ? undefined : "_blank"}
                                    rel="noopener noreferrer"
                                    title={row.displayName + (mobileApp ? " · Merlin 앱에서 열기" : " · eBird 새 창에서 열기")}
                                  >
                                    {row.displayName}
                                  </a>
                                ) : (
                                  <span title={row.displayName}>{row.displayName}</span>
                                )}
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
                                      aria-label={`${row.displayName} eBird 체크리스트`}
                                      title="eBird 체크리스트 열기"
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
                    ))}
                  </div>
                ))
              )}
              {listLimit < taxonomicResults.length && (
                <div ref={listSentinelRef} style={{ height: 1 }} aria-hidden="true" />
              )}
            </div>

            {/* Mobile bottom-half live settings dock for List tab */}
            {tabSettingsOpen && (
              <div className="mobile-bottom-sheet" role="region" aria-label="목록 설정">
                <header>
                  <strong>목록 설정</strong>
                  <button type="button" className="plain" aria-label="닫기" onClick={() => setTabSettingsOpen(false)}>
                    <X size={16} />
                  </button>
                </header>
                <div className="mobile-bottom-sheet-body">
                  <label className="settings-field">
                    <span>종 검색</span>
                    <input
                      aria-label="목록 설정 종 검색"
                      type="search"
                      placeholder="종명, 과명, 국가, 장소 검색"
                      value={query}
                      onChange={e => setQuery(e.target.value)}
                    />
                  </label>
                  <div className="settings-select-grid">
                    {countryOptions.length > 0 && (
                      <label className="settings-field">
                        <span>국가</span>
                        <select
                          aria-label="목록 설정 국가"
                          value={effectiveCountry}
                          onChange={e => handleCountryChange(e.target.value)}
                        >
                          <option value="">전세계 · {countryOptions.length}개국</option>
                          {countryOptions.map(o => (
                            <option key={o.code} value={o.code}>
                              {o.label} · {o.count}종
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {yearOptions.length > 0 && (
                      <label className="settings-field">
                        <span>연도</span>
                        <select
                          aria-label="목록 설정 연도"
                          value={effectiveYear}
                          onChange={e => handleYearChange(e.target.value)}
                        >
                          <option value="">모든 연도</option>
                          {yearOptions.map(([y, cnt]) => (
                            <option key={y} value={y}>
                              {y}년 · {cnt}종
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Global App Settings Dialog (Gear icon) */}
      <dialog
        ref={appSettingsRef}
        className="app-settings-dialog"
        aria-label="설정"
        onClose={() => setAppSettingsOpen(false)}
        onClick={e => {
          if (e.target === e.currentTarget) setAppSettingsOpen(false);
        }}
      >
        <header className="row app-settings-head">
          <h2>설정</h2>
          <button type="button" className="plain" aria-label="닫기" onClick={() => setAppSettingsOpen(false)}>
            <X size={18} />
          </button>
        </header>

        <div className="app-settings-actions">
          <button
            type="button"
            className="primary"
            disabled={uploading}
            onClick={() => csvPicker.current?.click()}
          >
            <Upload size={16} />
            {uploading ? "읽는 중…" : "파일 올리기"}
          </button>
          <button
            type="button"
            className="danger-ghost"
            onClick={() => {
              setAppSettingsOpen(false);
              onClear();
            }}
          >
            <Trash2 size={16} />
            데이터 지우기
          </button>
        </div>

        <div className="app-settings-credits">
          <p>
            스티커:{" "}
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
            ) · 지도: Esri,{" "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
              OpenStreetMap contributors
            </a>{" "}
            · 사진: Wikipedia / Wikimedia Commons
          </p>
          <p>
            eBird / Cornell Lab과 무관한 비공식 도구이며, 업로드한 CSV는 브라우저에서만 처리되고 서버로 전송되지
            않습니다.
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
          <button type="button" aria-label={image.sticker ? "스티커 닫기" : "사진 닫기"}>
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
