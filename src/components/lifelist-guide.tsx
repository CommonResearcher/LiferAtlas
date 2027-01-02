import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import extinctSpeciesCodes from "bird-taxonomy/data/guide-extinct-species.json";
import genusNamesKo from "../data/genus-names-ko.json";
import {
  loadGbifCountryFrequencies,
  peekGbifCountryFrequencies,
  type CountryFrequencyData,
  type GbifMonthRange,
} from "../lib/gbif-range";
import { buildFamilyCatalog, type OrderInfo } from "bird-taxonomy/lookup";
import { useFontScale } from "../lib/font-scale";
import { useLang } from "../lib/i18n";
import { loadBoolPref, savePref } from "../lib/prefs";
import { countryName } from "bird-taxonomy/regions";
import { loadStickerDict, type StickerDict } from "./bird-stickers";
import type { SummarySpecies } from "./lifelist-summary";
import {
  ExtinctBirdIcon,
  GuideObservationDates,
  GuidePhoto,
  GuideRangeMap,
  GuideSeasonBarChart,
  GuideSettingsIcon,
  GuideSizeScale,
  GuideSpeciesStatusRow,
  GuideTraits,
  RegionGlobeIcon,
  resolveObservedMonths,
  SpeciesBrandLinks,
  SpeciesCountIcon,
  SpeciesStickerArt as GuideSticker,
  TaxonomyTreeIcon,
  type ExpandPhoto,
} from "./species-detail-parts";

const catalog = buildFamilyCatalog();
const extinctSpecies = new Set(extinctSpeciesCodes);
const GENUS_NAMES_KO: Record<string, string> = genusNamesKo;
const sortOrders = ["taxonomy", "completion", "observation"] as const;
const MONTH_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const MONTH_SHORT_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function normalizeSearch(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function RecentObservationDot({ label }: { label: string }) {
  return <span className="guide-recent-dot" role="img" aria-label={label} title={label} />;
}

function scrollCardToTop(scroller: HTMLElement, card: HTMLElement, topOffset = 0) {
  const inset = Number.parseFloat(getComputedStyle(scroller).paddingTop);
  const target = Math.max(0, scroller.scrollTop + card.getBoundingClientRect().top
    - scroller.getBoundingClientRect().top - scroller.clientTop - inset - topOffset);
  const extraSpace = Math.max(0, Math.ceil(target + scroller.clientHeight - scroller.scrollHeight));
  if (extraSpace) scroller.style.setProperty("--guide-scroll-space", `${extraSpace}px`);
  scroller.scrollTop = target;

  return () => { scroller.style.removeProperty("--guide-scroll-space"); };
}

function guideColumns() {
  if (window.matchMedia("(min-width: 1320px)").matches) return 5;
  if (window.matchMedia("(min-width: 1000px)").matches) return 4;
  return window.matchMedia("(min-width: 700px)").matches ? 3 : 2;
}

function subscribeToGuideWidth(update: () => void) {
  window.addEventListener("resize", update);
  return () => window.removeEventListener("resize", update);
}

function pickCoverSpecies<T extends { code: string }>(species: T[], slots: number, dict: StickerDict | null) {
  if (!slots) return [];
  const illustrated = dict ? species.filter(bird => Object.hasOwn(dict.byCode, bird.code)) : [];
  if (illustrated.length < slots) {
    const fallback = species.filter(bird => !dict || !Object.hasOwn(dict.byCode, bird.code));
    return [...illustrated, ...fallback.slice(0, slots - illustrated.length)];
  }

  // Spread the picks across each group so adjacent species do not dominate the cover.
  return slots === 1 ? illustrated.slice(0, 1) : Array.from(
    { length: slots },
    (_, index) => illustrated[Math.round(index * (illustrated.length - 1) / (slots - 1))],
  );
}

export default function LifeListGuide({ items, worldwideItems, country, mobileApp, expandPhoto, onOpenRegion, regionPickerOpen }: {
  items: SummarySpecies[];
  worldwideItems: SummarySpecies[];
  country: string;
  mobileApp: boolean;
  expandPhoto: ExpandPhoto;
  onOpenRegion?: () => void;
  regionPickerOpen: boolean;
}) {
  const { L, lang, isKo } = useLang();
  const { fontScale } = useFontScale();
  const [dict, setDict] = useState<StickerDict | null>(null);
  const [barMetrics, setBarMetrics] = useState({ cardWidth: 0, digitWidth: 8 });
  const [regionLists, setRegionLists] = useState<Record<string, string> | null>();
  const [openFamily, setOpenFamily] = useState<number | null>();
  const [openSpecies, setOpenSpecies] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<(typeof sortOrders)[number]>("taxonomy");
  const [groupUnseen, setGroupUnseen] = useState(false);
  const [worldwide, setWorldwide] = useState(false);
  const [hideExtinct, setHideExtinct] = useState(() => loadBoolPref("guide.hideExtinct", false));
  const [completeOnly, setCompleteOnly] = useState(false);

  useEffect(() => {
    savePref("guide.hideExtinct", hideExtinct);
  }, [hideExtinct]);
  const [guideSettingsOpen, setGuideSettingsOpen] = useState(false);
  const [monthFilterEnabled, setMonthFilterEnabled] = useState(false);
  const [rangeStartMonth, setRangeStartMonth] = useState(1);
  const [rangeEndMonth, setRangeEndMonth] = useState(12);
  const activeMonthRange: GbifMonthRange | null = useMemo(
    () => (monthFilterEnabled ? { start: rangeStartMonth, end: rangeEndMonth } : null),
    [monthFilterEnabled, rangeStartMonth, rangeEndMonth],
  );
  const [countryFreq, setCountryFreq] = useState<CountryFrequencyData | null | undefined>(
    () => (country && country !== "XX" ? peekGbifCountryFrequencies(country, activeMonthRange) : null),
  );
  const formatMonthLabel = (m: number) => (isKo ? `${m}월` : MONTH_SHORT_EN[m - 1]);
  const monthBadgeLabel = rangeStartMonth === rangeEndMonth
    ? formatMonthLabel(rangeStartMonth)
    : (isKo ? `${rangeStartMonth}~${rangeEndMonth}월` : `${MONTH_SHORT_EN[rangeStartMonth - 1]}–${MONTH_SHORT_EN[rangeEndMonth - 1]}`);
  const panel = useRef<HTMLElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const splitListRef = useRef<HTMLDivElement>(null);
  const splitDetailBodyRef = useRef<HTMLDivElement>(null);
  const activeCard = useRef<HTMLElement>(null);
  const activeSpeciesCard = useRef<HTMLLIElement>(null);
  const speciesHistoryPushedRef = useRef(false);
  const columns = useSyncExternalStore(subscribeToGuideWidth, guideColumns, () => 2);
  const isSplitDesktop = columns >= 4;
  const observationItems = worldwide ? worldwideItems : items;
  const seen = useMemo(() => new Map(
    observationItems.flatMap(item => item.code ? [[item.code, item] as const] : []),
  ), [observationItems]);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const recentStart = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - 29);
  const recentSpecies = useMemo(() => {
    const codes = new Set<string>();
    for (const [code, record] of seen) {
      if (!record.date) continue;
      const firstSeen = Date.parse(record.date + "T00:00:00Z");
      if (firstSeen >= recentStart && firstSeen <= today) codes.add(code);
    }
    return codes;
  }, [recentStart, seen, today]);
  const region = country ? regionLists?.[country] : undefined;
  const hasObservedFallback = Boolean(country && regionLists !== undefined && region === undefined && items.length > 0);
  const regionFamilies = useMemo(() => {
    if (country && region === undefined && !hasObservedFallback) return [];
    const regionalCodes = country
      ? new Set((region ?? "").split(" ").filter(Boolean))
      : null;
    if (regionalCodes) {
      for (const item of items) {
        if (item.code) regionalCodes.add(item.code);
      }
    }

    return catalog.flatMap(family => {
      const baseSpecies = regionalCodes ? family.species.filter(bird => regionalCodes.has(bird.code)) : family.species;
      const species = hideExtinct ? baseSpecies.filter(bird => !extinctSpecies.has(bird.code)) : baseSpecies;
      if (!species.length) return [];
      const eligible = species.filter(bird => !extinctSpecies.has(bird.code));
      const count = eligible.filter(bird => seen.has(bird.code)).length;
      const total = eligible.length;
      return [{ ...family, species, count, total, complete: total > 0 && count === total }];
    });
  }, [country, hasObservedFallback, hideExtinct, items, region, seen]);

  const totals = regionFamilies.reduce((summary, family) => ({
    seen: summary.seen + family.count,
    species: summary.species + family.total,
    completed: summary.completed + Number(family.complete),
    families: summary.families + Number(family.total > 0),
  }), { seen: 0, species: 0, completed: 0, families: 0 });
  const searchTerm = normalizeSearch(query);
  const filtering = Boolean(searchTerm);
  const visibleFamilies = useMemo(() => regionFamilies.flatMap(family => {
    if (completeOnly && !family.complete) return [];
    if (!filtering) return [{ ...family, matches: family.species }];
    const order = family.order;
    const familyMatched = [family.korean, family.english, family.scientific]
      .some(name => name && normalizeSearch(name).includes(searchTerm));
    const orderMatched = Boolean(order) && (
      (Boolean(order!.korean) && searchTerm.endsWith("목") && normalizeSearch(order!.korean).includes(searchTerm))
      || (searchTerm.includes("formes") && normalizeSearch(order!.scientific).includes(searchTerm))
      || [order!.korean, order!.scientific].some(name => name && normalizeSearch(name) === searchTerm)
    );
    if (familyMatched || orderMatched) {
      return [{ ...family, matches: family.species }];
    }
    const matches = family.species.filter(species => {
      const genus = (species.scientific ?? "").trim().split(/\s+/)[0] ?? "";
      const genusKo = genus ? GENUS_NAMES_KO[genus] : undefined;
      return [species.korean, species.english, species.scientific, genusKo]
        .some(name => name && normalizeSearch(name).includes(searchTerm));
    });
    return matches.length ? [{ ...family, matches }] : [];
  }), [regionFamilies, completeOnly, filtering, searchTerm]);
  const matchCount = visibleFamilies.reduce((count, family) =>
    count + family.matches.filter(species => !extinctSpecies.has(species.code)).length, 0);
  const hasExtinctMatches = filtering && visibleFamilies.some(family =>
    family.matches.some(species => extinctSpecies.has(species.code)));
  const expandedFamily = openFamily === undefined && searchTerm && visibleFamilies.length === 1
    ? visibleFamilies[0].index : openFamily;
  const selectedSpeciesInfo = useMemo(() => {
    if (!isSplitDesktop || !openSpecies) return null;
    for (const family of regionFamilies) {
      const species = family.species.find(bird => bird.code === openSpecies);
      if (species) return { family, species };
    }
    return null;
  }, [isSplitDesktop, openSpecies, regionFamilies]);
  const splitOpen = selectedSpeciesInfo !== null;
  const gridColumns = splitOpen ? 2 : columns;
  const hasOpenSpecies = Boolean(openSpecies && expandedFamily != null);
  const livingFamilies = visibleFamilies.filter(family => family.total > 0);
  const hasLivingFamilies = livingFamilies.length > 0;
  const latestFirstSeen = (family: (typeof livingFamilies)[number]) =>
    family.species.reduce((latest, species) => {
      const date = extinctSpecies.has(species.code) ? undefined : seen.get(species.code)?.date;
      return date && date > latest ? date : latest;
    }, "");
  if (sortOrder === "completion") {
    const completionRank = (family: (typeof livingFamilies)[number]) => {
      if (family.count === 0) return 3;
      if (family.complete) return 0;
      if (family.total - family.count === 1) return 1;
      return 2;
    };
    livingFamilies.sort((a, b) => {
      const rankA = completionRank(a);
      const rankB = completionRank(b);
      if (rankA !== rankB) return rankA - rankB;
      if (rankA === 0 || rankA === 1) return b.total - a.total || a.index - b.index;
      if (rankA === 2) {
        return (b.count / b.total) - (a.count / a.total)
          || (a.total - a.count) - (b.total - b.count)
          || b.total - a.total
          || a.index - b.index;
      }
      return a.index - b.index;
    });
  } else if (sortOrder === "observation") {
    const dates = new Map(livingFamilies.map(family => [family.index, latestFirstSeen(family)]));
    livingFamilies.sort((a, b) =>
      (dates.get(b.index) ?? "").localeCompare(dates.get(a.index) ?? "")
      || Number(b.count > 0) - Number(a.count > 0) || a.index - b.index);
  }
  const sections = [
    {
      key: "families",
      families: groupUnseen ? livingFamilies.filter(family => family.count > 0) : livingFamilies,
    },
    {
      key: "unseen",
      heading: L("아직 관찰하지 않은 과", "Families not yet seen"),
      families: groupUnseen ? livingFamilies.filter(family => family.count === 0) : [],
    },
    {
      key: "extinct",
      heading: L("멸종한 과", "Extinct families"),
      families: visibleFamilies.filter(family => family.total === 0),
    },
  ].filter(section => section.families.length > 0);
  const sortLabels = {
    taxonomy: L("과 순서", "Taxonomy"),
    completion: L("완성도 순", "Completion"),
    observation: L("관찰 순", "Recent"),
  };

  const selectSpecies = (nextCode: string | null) => {
    if (nextCode !== null) {
      try {
        const baseState = window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {};
        if (!speciesHistoryPushedRef.current) {
          window.history.pushState({ ...baseState, guideSpecies: nextCode }, "", window.location.href);
          speciesHistoryPushedRef.current = true;
        } else {
          window.history.replaceState({ ...baseState, guideSpecies: nextCode }, "", window.location.href);
        }
      } catch {}
      setOpenSpecies(nextCode);
      return;
    }
    setOpenSpecies(null);
    if (speciesHistoryPushedRef.current) {
      speciesHistoryPushedRef.current = false;
      try {
        if ((window.history.state as { guideSpecies?: unknown } | null)?.guideSpecies) {
          window.history.back();
        }
      } catch {}
    }
  };

  useEffect(() => {
    try {
      const current = window.history.state;
      if (current && typeof current === "object" && "guideSpecies" in current) {
        const next = { ...(current as Record<string, unknown>) };
        delete next.guideSpecies;
        window.history.replaceState(next, "", window.location.href);
      }
    } catch {}
    const onPopState = (e: PopStateEvent) => {
      const state = e.state as { guideSpecies?: unknown } | null;
      const nextCode = typeof state?.guideSpecies === "string" ? state.guideSpecies : null;
      speciesHistoryPushedRef.current = Boolean(nextCode);
      setOpenSpecies(nextCode);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    setOpenFamily(undefined);
    speciesHistoryPushedRef.current = false;
    setOpenSpecies(null);
    panel.current?.parentElement?.scrollTo({ top: 0 });
  }, [country]);

  useEffect(() => {
    if (!country || country === "XX") {
      setCountryFreq(null);
      return;
    }
    const cached = peekGbifCountryFrequencies(country, activeMonthRange);
    if (cached) {
      setCountryFreq(cached);
      return;
    }
    let active = true;
    setCountryFreq(undefined);
    void loadGbifCountryFrequencies(country, activeMonthRange).then(data => {
      if (active) setCountryFreq(data);
    });
    return () => { active = false; };
  }, [country, activeMonthRange]);

  useEffect(() => {
    if (!country || regionLists !== undefined) return;
    let active = true;
    import("bird-taxonomy/data/guide-regions.json")
      .then(({ default: data }) => { if (active) setRegionLists(data); })
      .catch(() => { if (active) setRegionLists(null); });
    return () => { active = false; };
  }, [country, regionLists]);

  useEffect(() => {
    let active = true;
    void loadStickerDict().then(next => { if (active) setDict(next); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!guideSettingsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setGuideSettingsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setGuideSettingsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [guideSettingsOpen]);

  useLayoutEffect(() => {
    splitDetailBodyRef.current?.scrollTo({ top: 0 });
  }, [openSpecies]);

  useLayoutEffect(() => {
    const root = panel.current;
    const bar = controls.current;
    if (!root) return;
    const syncControlsHeight = () => {
      const h = bar ? Math.round(bar.getBoundingClientRect().height) : 0;
      root.style.setProperty("--guide-controls-height", `${h}px`);
    };
    syncControlsHeight();
    if (!bar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncControlsHeight);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [columns, fontScale, splitOpen, regionFamilies.length]);

  useLayoutEffect(() => {
    const scroller = panel.current?.parentElement;
    const card = openSpecies ? activeSpeciesCard.current : null;
    const grid = card?.parentElement;
    const orderHeaderHeight = (el: HTMLElement | null) =>
      el?.closest(".guide-order-group")?.querySelector<HTMLElement>(".guide-order-divider")?.offsetHeight ?? 0;
    const controlsHeight = controls.current?.offsetHeight ?? 0;
    if (splitOpen) {
      if (card && grid) {
        const cardRect = card.getBoundingClientRect();
        const gridRect = grid.getBoundingClientRect();
        if (cardRect.top < gridRect.top) {
          grid.scrollTop += cardRect.top - gridRect.top;
        } else if (cardRect.bottom > gridRect.bottom) {
          grid.scrollTop += cardRect.bottom - gridRect.bottom;
        }
      }
      if (activeCard.current && splitListRef.current) {
        return scrollCardToTop(
          splitListRef.current,
          activeCard.current,
          controlsHeight + orderHeaderHeight(activeCard.current),
        );
      }
      return;
    }
    if (card && grid) {
      const cleanGrid = scrollCardToTop(grid, card);
      const cleanOuter = scroller
        ? scrollCardToTop(scroller, card, controlsHeight + orderHeaderHeight(card))
        : undefined;
      return () => {
        cleanGrid();
        cleanOuter?.();
      };
    }
    if (openFamily == null || !activeCard.current || !scroller) return;
    return scrollCardToTop(
      scroller,
      activeCard.current,
      controlsHeight + orderHeaderHeight(activeCard.current),
    );
  }, [expandedFamily, openFamily, openSpecies, columns, splitOpen]);

  useLayoutEffect(() => {
    const root = panel.current;
    if (!root || !hasLivingFamilies) return;
    const measure = () => {
      const sampleTotal = root.querySelector<HTMLElement>(".guide-family .guide-family-progress-total");
      const sampleBar = sampleTotal?.closest<HTMLElement>(".guide-family-progress") ?? null;
      if (!sampleBar) return;
      const totalText = sampleTotal?.textContent ?? "";
      const measuredDigit = sampleTotal && totalText.length
        ? sampleTotal.getBoundingClientRect().width / totalText.length
        : Number.parseFloat(getComputedStyle(sampleBar).fontSize) * 0.62;
      const next = {
        cardWidth: sampleBar.clientWidth,
        digitWidth: measuredDigit > 0 ? measuredDigit : 8,
      };
      setBarMetrics(prev =>
        prev.cardWidth === next.cardWidth &&
        Math.abs(prev.digitWidth - next.digitWidth) < 0.05
          ? prev
          : next,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [columns, expandedFamily, fontScale, hasLivingFamilies, splitOpen]);

  const heading = country
    ? countryName(country, lang)
    : L("전 세계", "World");

  const renderProgress = (family: (typeof visibleFamilies)[number], title: string) => {
    const { count, total, complete } = family;
    const filledPercent = total ? 100 * count / total : 0;
    const countDigits = String(count).length;
    const totalDigits = String(total).length;
    const labelDigits = countDigits + totalDigits;
    const barWidth = barMetrics.cardWidth;
    const fitsInside = barWidth > 0
      ? (barWidth * count / total) >= countDigits * barMetrics.digitWidth + 13
      : filledPercent >= countDigits * 7 + 8;
    const countPosition = fitsInside
      ? { insetInlineEnd: `max(calc(${100 - filledPercent}% + 5px), calc(${totalDigits}ch + 16px))` }
      : { insetInlineStart: `min(calc(${filledPercent}% + 5px), calc(100% - ${labelDigits}ch - 16px))` };
    return (
      <span className="guide-family-progress">
        {total > 0 ? <>
          <progress aria-label={L(`${title} 관찰한 종`, `${title} species seen`)} value={count} max={total} />
          <span aria-hidden="true" className="guide-family-progress-labels"
            style={{ clipPath: `inset(0 0 0 ${filledPercent}%)` }}>
            {count > 0 && !complete &&
              <span className="guide-family-progress-count" style={countPosition}>{count}</span>}
            <span className="guide-family-progress-total">{total}</span>
          </span>
          <span aria-hidden="true" className="guide-family-progress-labels guide-family-progress-labels-filled"
            style={{ clipPath: `inset(0 ${100 - filledPercent}% 0 0)` }}>
            {count > 0 && !complete &&
              <span className="guide-family-progress-count" style={countPosition}>{count}</span>}
            <span className="guide-family-progress-total">{total}</span>
          </span>
        </> : L("집계 제외", "Excluded from totals")}
      </span>
    );
  };

  const renderSpeciesDetailContent = (
    species: (typeof regionFamilies)[number]["species"][number],
    record: SummarySpecies | undefined,
    recordId: string,
    isSplitPane: boolean,
    familyContext?: string,
  ) => {
    const name = (isKo && species.korean) || species.english;
    const isExtinct = extinctSpecies.has(species.code);
    const sticker = <GuideSticker dict={dict} code={species.code} extinct={isExtinct} />;
    const firstYear = record?.date?.match(/^(\d{4})-/)?.[1];
    const observedMonths = resolveObservedMonths(record);
    const names = <>
      <strong>
        {recentSpecies.has(species.code) &&
          <RecentObservationDot label={L("최근 30일 내 최초 관찰", "First seen in the last 30 days")} />}
        {name}
      </strong>
      {extinctSpecies.has(species.code) &&
        <span className="guide-species-taxonomy">{L("멸종", "Extinct")}</span>}
      {(name !== species.english || species.scientific) && <span className="guide-species-taxonomy">
        {name !== species.english && <span lang="en">{species.english}</span>}
        {species.scientific && <i>{species.scientific}</i>}
      </span>}
    </>;
    return (
      <>
        <div className="guide-species-card">
          {isSplitPane ? (
            <div className="guide-species-art">{sticker}</div>
          ) : (
            <button type="button" className="guide-species-art guide-species-button"
              aria-label={record
                ? L(`${name} 관찰 기록`, `${name} observation details`)
                : L(`${name} 종 정보`, `${name} species details`)}
              aria-expanded={true} aria-controls={recordId}
              onClick={() => selectSpecies(null)}>
              {sticker}
            </button>
          )}
        </div>
        <div id={recordId} className="guide-observation">
          <div className="guide-observation-heading">
            <div className="guide-observation-name">
              <GuideSpeciesStatusRow
                code={species.code}
                scientific={species.scientific}
                scientificAliases={species.scientificAliases}
                country={country}
                countryFreq={countryFreq}
                countryFreqLoading={countryFreq === undefined}
                monthRange={activeMonthRange}
                familyContext={familyContext}
              />
              {names}
            </div>
            {record && (firstYear || record.observationCount !== undefined) && (
              <div className="guide-observation-meta">
                {firstYear && <span className="guide-first-year"
                  aria-label={L(`최초 관찰 연도 ${firstYear}년`, `First seen in ${firstYear}`)}
                  title={L("최초 관찰 연도", "First observed year")}>{firstYear}</span>}
                {record.observationCount !== undefined && (
                  <span className="guide-sighting-count"
                    aria-label={L(`관찰 횟수 ${record.observationCount.toLocaleString(lang)}회`, `Sightings: ${record.observationCount.toLocaleString(lang)}`)}
                    title={L("관찰 횟수", "Sightings")}>
                    {isKo ? `${record.observationCount.toLocaleString(lang)}회` : `${record.observationCount.toLocaleString(lang)}×`}
                  </span>
                )}
              </div>
            )}
          </div>
          {record && <GuideObservationDates record={record} />}
        </div>
        <div className="guide-reference-row">
          <GuidePhoto
            name={name}
            english={species.english}
            scientific={species.scientific}
            mediaIds={record?.mediaIds}
            expandPhoto={expandPhoto}
          />
          <div className="guide-observation guide-reference-details">
            <GuideTraits code={species.code} />
            <SpeciesBrandLinks code={species.code} mobileApp={mobileApp} />
          </div>
        </div>
        <GuideSizeScale code={species.code} dict={dict} />
        <GuideSeasonBarChart
          scientific={species.scientific}
          scientificAliases={species.scientificAliases}
          country={country}
          monthRange={activeMonthRange}
          observedMonths={observedMonths}
        />
        <GuideRangeMap
          name={name}
          scientific={species.scientific}
          scientificAliases={species.scientificAliases}
          monthRange={activeMonthRange}
        />
      </>
    );
  };

  const renderSpeciesGrid = (family: (typeof visibleFamilies)[number], title: string, detailId: string) => {
    const details = family.matches;
    const inlineSpeciesCols = gridColumns * 2;
    const halfCols = Math.floor(inlineSpeciesCols / 2);
    type SpeciesGroup = { genus: string; species: typeof details };
    const genusGroups: SpeciesGroup[] = [];
    for (const species of details) {
      const genus = (species.scientific ?? "").trim().split(/\s+/)[0] ?? "";
      const last = genusGroups[genusGroups.length - 1];
      if (last && last.genus === genus) {
        last.species.push(species);
      } else {
        genusGroups.push({ genus, species: [species] });
      }
    }
    const showGenusDividers = genusGroups.length > 0;
    type RenderBlock =
      | { kind: "single"; group: SpeciesGroup; groupIdx: number }
      | { kind: "pair"; left: SpeciesGroup; right: SpeciesGroup; leftIdx: number; rightIdx: number };
    const blocks: RenderBlock[] = [];
    for (let i = 0; i < genusGroups.length; i++) {
      const curr = genusGroups[i];
      const next = genusGroups[i + 1];
      if (showGenusDividers && next && curr.species.length <= halfCols && next.species.length <= halfCols) {
        blocks.push({ kind: "pair", left: curr, right: next, leftIdx: i, rightIdx: i + 1 });
        i++;
      } else {
        blocks.push({ kind: "single", group: curr, groupIdx: i });
      }
    }

    const renderGenusDivider = (
      genus: string,
      key: string,
      opts: { firstRow: boolean; side?: "left" | "right" },
    ) => {
      if (!genus) return null;
      const koGenus = isKo ? GENUS_NAMES_KO[genus] : undefined;
      const className = opts.side === "left"
        ? "guide-genus-divider guide-genus-divider-left"
        : opts.side === "right"
          ? "guide-genus-divider guide-genus-divider-right"
          : "guide-genus-divider";
      const style = opts.side === "left"
        ? { gridColumn: `1 / span ${halfCols}` }
        : opts.side === "right"
          ? { gridColumn: `${halfCols + 1} / span ${halfCols}` }
          : undefined;
      return (
        <li
          key={key}
          className={className}
          data-first-row={opts.firstRow || undefined}
          style={style}
        >
          {koGenus && <span className="guide-genus-ko">{koGenus}</span>}
          <i lang="la">{genus}</i>
        </li>
      );
    };

    const renderSpeciesTile = (species: (typeof details)[number], pairDivider = false) => {
      const record = seen.get(species.code);
      const selected = openSpecies === species.code;
      const isExtinct = extinctSpecies.has(species.code);
      const name = (isKo && species.korean) || species.english;
      const recordId = "guide-record-" + species.code;
      const sticker = <GuideSticker dict={dict} code={species.code} extinct={isExtinct} />;
      const names = <>
        <strong>
          {recentSpecies.has(species.code) &&
            <RecentObservationDot label={L("최근 30일 내 최초 관찰", "First seen in the last 30 days")} />}
          {name}
        </strong>
        {isExtinct &&
          <span className="guide-species-taxonomy">{L("멸종", "Extinct")}</span>}
        {(name !== species.english || species.scientific) && <span className="guide-species-taxonomy">
          {name !== species.english && <span lang="en">{species.english}</span>}
          {species.scientific && <i>{species.scientific}</i>}
        </span>}
      </>;
      return (
        <li
          key={species.code}
          className="guide-species"
          data-seen={Boolean(record)}
          data-extinct={isExtinct || undefined}
          data-expanded={false}
          data-selected={selected || undefined}
          data-pair-divider={pairDivider || undefined}
          ref={isSplitDesktop && selected ? activeSpeciesCard : undefined}
        >
          <div className="guide-species-card">
            <button type="button" className="guide-species-art guide-species-button"
              aria-label={record
                ? L(`${name} 관찰 기록`, `${name} observation details`)
                : L(`${name} 종 정보`, `${name} species details`)}
              aria-expanded={selected}
              aria-controls={!isSplitDesktop && selected ? recordId : undefined}
              onClick={() => selectSpecies(openSpecies === species.code ? null : species.code)}>
              {sticker}
            </button>
            {names}
          </div>
        </li>
      );
    };

    return (
      <ul
        id={detailId}
        className="guide-species-grid"
        aria-label={title}
        tabIndex={0}
        style={{ gridTemplateColumns: `repeat(${inlineSpeciesCols}, minmax(0, 1fr))` }}
      >
        {blocks.map((block, blockIdx) => {
          const isFirstRow = blockIdx === 0;
          if (block.kind === "pair") {
            const leftGap = halfCols - block.left.species.length;
            const rightGap = halfCols - block.right.species.length;
            const pairActiveEntry = !isSplitDesktop
              ? (block.left.species.find(species => species.code === openSpecies)
                ?? block.right.species.find(species => species.code === openSpecies)
                ?? null)
              : null;
            const pairActiveRecord = pairActiveEntry ? seen.get(pairActiveEntry.code) : undefined;
            return (
              <Fragment key={`pair-${block.leftIdx}-${block.left.genus}-${block.right.genus}`}>
                {renderGenusDivider(block.left.genus, `genus-${block.leftIdx}-${block.left.genus}`, {
                  firstRow: isFirstRow,
                  side: "left",
                })}
                {renderGenusDivider(block.right.genus, `genus-${block.rightIdx}-${block.right.genus}`, {
                  firstRow: isFirstRow,
                  side: "right",
                })}
                {block.left.species.map((species, idx) =>
                  renderSpeciesTile(species, leftGap === 0 && idx === block.left.species.length - 1),
                )}
                {leftGap > 0 && (
                  <li
                    className="guide-genus-gap guide-genus-gap-left"
                    aria-hidden="true"
                    style={{ gridColumn: `${block.left.species.length + 1} / span ${leftGap}` }}
                  />
                )}
                {block.right.species.map(species => renderSpeciesTile(species))}
                {rightGap > 0 && (
                  <li
                    className="guide-genus-gap"
                    aria-hidden="true"
                    style={{ gridColumn: `${halfCols + block.right.species.length + 1} / span ${rightGap}` }}
                  />
                )}
                {pairActiveEntry && (
                  <li
                    key={`${pairActiveEntry.code}-detail`}
                    className="guide-species"
                    data-seen={Boolean(pairActiveRecord)}
                    data-extinct={extinctSpecies.has(pairActiveEntry.code) || undefined}
                    data-expanded={true}
                    ref={activeSpeciesCard}
                  >
                    {renderSpeciesDetailContent(pairActiveEntry, pairActiveRecord, "guide-record-" + pairActiveEntry.code, false)}
                  </li>
                )}
              </Fragment>
            );
          }

          const { group, groupIdx } = block;
          const groupActiveIndex = !isSplitDesktop
            ? group.species.findIndex(species => species.code === openSpecies)
            : -1;
          const inlineDetailAfterIndex = groupActiveIndex >= 0
            ? Math.min(
              group.species.length - 1,
              Math.floor(groupActiveIndex / inlineSpeciesCols) * inlineSpeciesCols + inlineSpeciesCols - 1,
            )
            : -1;
          const activeEntry = inlineDetailAfterIndex >= 0 ? group.species[groupActiveIndex] : null;
          const activeRecord = activeEntry ? seen.get(activeEntry.code) : undefined;
          return (
            <Fragment key={`genus-${groupIdx}-${group.genus}`}>
              {showGenusDividers && renderGenusDivider(group.genus, `genus-hdr-${groupIdx}-${group.genus}`, {
                firstRow: isFirstRow,
              })}
              {group.species.map((species, idx) => (
                <Fragment key={species.code}>
                  {renderSpeciesTile(species)}
                  {idx === inlineDetailAfterIndex && activeEntry && (
                    <li
                      key={`${activeEntry.code}-detail`}
                      className="guide-species"
                      data-seen={Boolean(activeRecord)}
                      data-extinct={extinctSpecies.has(activeEntry.code) || undefined}
                      data-expanded={true}
                      ref={activeSpeciesCard}
                    >
                      {renderSpeciesDetailContent(activeEntry, activeRecord, "guide-record-" + activeEntry.code, false)}
                    </li>
                  )}
                </Fragment>
              ))}
            </Fragment>
          );
        })}
      </ul>
    );
  };

  const sectionsMarkup = sections.map(({ key, heading, families }) => {
    const showOrderDividers = sortOrder === "taxonomy" && families.length > 0;
    const renderFamilyCard = (family: (typeof families)[number], orderDivider = false) => {
      const open = expandedFamily === family.index;
      const title = (isKo && family.korean) || family.english;
      const { count, total, complete } = family;
      const coverPool = total > 0
        ? family.species.filter(species => !extinctSpecies.has(species.code))
        : family.species;
      const coverLimit = Math.min(7, 3 + Math.max(0, Math.ceil(Math.log2(coverPool.length / 6))));
      const coverCount = Math.min(coverLimit, coverPool.length);
      const proportionalSeen = total > 0 ? Math.round(coverCount * count / total) : 0;
      const seenSlots = count > 0 && !complete
        ? Math.min(coverCount - 1, Math.max(1, proportionalSeen)) : proportionalSeen;
      const covers = [
        ...pickCoverSpecies(coverPool.filter(species => total > 0 && seen.has(species.code)), seenSlots, dict)
          .map(species => ({ code: species.code, observed: true })),
        ...pickCoverSpecies(coverPool.filter(species => total === 0 || !seen.has(species.code)), coverCount - seenSlots, dict)
          .map(species => ({ code: species.code, observed: false })),
      ];
      const isExtinctFamily = total === 0;
      const detailId = "guide-family-" + family.index;
      return (
        <article
          key={family.index}
          className="guide-family"
          data-open={open}
          data-complete={complete}
          data-extinct={isExtinctFamily || undefined}
          data-order-divider={orderDivider || undefined}
          ref={open ? activeCard : undefined}
        >
          <button type="button" className="guide-family-toggle" aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            onClick={() => {
              setOpenFamily(open ? null : family.index);
              if (!isSplitDesktop) selectSpecies(null);
            }}>
            {isExtinctFamily ? (
              <span className="guide-cover guide-cover-extinct" aria-hidden="true">
                <span className="guide-cover-sticker" data-seen="false">
                  <ExtinctBirdIcon />
                </span>
              </span>
            ) : (
              <span className="guide-cover" aria-hidden="true"
                style={{ gridTemplateColumns: `repeat(${Math.max(1, coverCount)}, minmax(0, 1fr))` }}>
                {covers.map(({ code, observed }) => (
                  <span key={code} className="guide-cover-sticker" data-seen={observed}>
                    <GuideSticker dict={dict} code={code} />
                  </span>
                ))}
              </span>
            )}
            <span className="guide-family-heading">
              <span className="guide-family-names">
                <strong>
                  {family.species.some(species => recentSpecies.has(species.code)) &&
                    <RecentObservationDot label={L("최근 30일 내 처음 관찰한 종이 있는 과", "Family with a species first seen in the last 30 days")} />}
                  {title}
                </strong>
                {isKo && family.korean && family.english !== title &&
                  <span className="guide-family-english" lang="en" title={family.english}>{family.english}</span>}
              </span>
              <ChevronDown aria-hidden="true" />
            </span>
            {renderProgress(family, title)}
          </button>
        </article>
      );
    };

    const renderDrawer = (entry: (typeof families)[number]) => {
      const entryTitle = (isKo && entry.korean) || entry.english;
      return (
        <div
          key={`drawer-${entry.index}`}
          className="guide-family-drawer"
          data-complete={entry.complete || undefined}
          data-species-open={(!isSplitDesktop && Boolean(openSpecies)) || undefined}
        >
          {renderSpeciesGrid(entry, entryTitle, `guide-family-${entry.index}`)}
        </div>
      );
    };

    if (!showOrderDividers) {
      const openIndex = families.findIndex(family => family.index === expandedFamily);
      const drawerAfterIndex = openIndex >= 0
        ? Math.min(families.length - 1, Math.floor(openIndex / gridColumns) * gridColumns + gridColumns - 1)
        : -1;
      const openFamilyEntry = openIndex >= 0 ? families[openIndex] : null;
      return (
        <div key={key} className="guide-family-section" data-section={key}>
          {heading && <h3>{heading}</h3>}
          <div className="guide-grid" style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}>
            {families.map((family, idx) => (
              <Fragment key={family.index}>
                {renderFamilyCard(family)}
                {idx === drawerAfterIndex && openFamilyEntry && renderDrawer(openFamilyEntry)}
              </Fragment>
            ))}
          </div>
        </div>
      );
    }

    type OrderGroup = { order: OrderInfo; families: typeof families };
    const orderGroups: OrderGroup[] = [];
    for (const family of families) {
      const order: OrderInfo = family.order ?? { index: -1, korean: "", scientific: "Other" };
      const last = orderGroups[orderGroups.length - 1];
      if (last && last.order.scientific === order.scientific) {
        last.families.push(family);
      } else {
        orderGroups.push({ order, families: [family] });
      }
    }

    const renderOrderHeader = (order: OrderInfo, headerKey: string, firstRow: boolean) => {
      const hasKo = isKo && Boolean(order.korean);
      const orderLabel = hasKo ? order.korean : order.scientific;
      return (
        <div
          key={headerKey}
          className="guide-order-divider"
          data-first-row={firstRow || undefined}
          title={hasKo ? `${order.korean} (${order.scientific})` : order.scientific}
        >
          <span className="guide-order-name" lang={hasKo ? undefined : "la"}>{orderLabel}</span>
          {hasKo && <i lang="la">{order.scientific}</i>}
        </div>
      );
    };

    return (
      <div key={key} className="guide-family-section" data-section={key}>
        {heading && <h3>{heading}</h3>}
        {orderGroups.map((group, groupIdx) => {
          const isFirstRow = groupIdx === 0;
          const localOpenIdx = group.families.findIndex(f => f.index === expandedFamily);
          const drawerAfterIdx = localOpenIdx >= 0
            ? Math.min(
              group.families.length - 1,
              Math.floor(localOpenIdx / gridColumns) * gridColumns + gridColumns - 1,
            )
            : -1;
          const openEntry = localOpenIdx >= 0 ? group.families[localOpenIdx] : null;
          const trailingCols = group.families.length % gridColumns === 0
            ? 0
            : gridColumns - (group.families.length % gridColumns);

          return (
            <div key={`order-${groupIdx}-${group.order.scientific}`} className="guide-order-group">
              {renderOrderHeader(group.order, `order-hdr-${groupIdx}-${group.order.scientific}`, isFirstRow)}
              <div className="guide-grid" style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}>
                {group.families.map((family, idx) => (
                  <Fragment key={family.index}>
                    {renderFamilyCard(family)}
                    {idx === group.families.length - 1 && trailingCols > 0 && (
                      <div
                        className="guide-order-card-gap"
                        style={{ gridColumn: `span ${trailingCols}` }}
                        aria-hidden="true"
                      />
                    )}
                    {idx === drawerAfterIdx && openEntry && renderDrawer(openEntry)}
                  </Fragment>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  });

  const selectedFamilyTitle = selectedSpeciesInfo
    ? (() => {
      const fam = selectedSpeciesInfo.family;
      const famTitle = (isKo && fam.korean) || fam.english;
      const order = fam.order;
      const orderTitle = order ? ((isKo && order.korean) || order.scientific) : "";
      return orderTitle ? `${orderTitle} · ${famTitle}` : famTitle;
    })()
    : "";
  const selectedSpeciesName = selectedSpeciesInfo
    ? ((isKo && selectedSpeciesInfo.species.korean) || selectedSpeciesInfo.species.english)
    : "";
  const selectedRecord = selectedSpeciesInfo ? seen.get(selectedSpeciesInfo.species.code) : undefined;

  const headerMarkup = (
    <>
      <header className="guide-title">
        <h2>{onOpenRegion ? <button type="button" className="guide-region-trigger"
          aria-haspopup="dialog" aria-expanded={regionPickerOpen}
          title={L("지역 선택", "Select region")} onClick={onOpenRegion}>
          <RegionGlobeIcon />
          <span>{heading}</span>
        </button> : <span className="guide-region-static"><RegionGlobeIcon /><span>{heading}</span></span>}</h2>
        {totals.species > 0 && <div className="guide-totals" aria-live="polite">
          <span className="guide-total-row"
            aria-label={L(`관찰 ${totals.seen} / ${totals.species} 종`, `Seen ${totals.seen} of ${totals.species} species`)}
            title={L(`관찰 ${totals.seen} / ${totals.species} 종`, `Seen ${totals.seen} of ${totals.species} species`)}>
            <span className="guide-total-unit"><SpeciesCountIcon /></span>
            <strong className="guide-total-num">{totals.seen}</strong>
            <span className="guide-total-sep" aria-hidden="true">/</span>
            <strong className="guide-total-den">{totals.species}</strong>
          </span>
          <button type="button" className="guide-total-row guide-complete-filter" aria-pressed={completeOnly}
            aria-label={L(`완성 ${totals.completed} / ${totals.families} 과`, `Completed ${totals.completed} of ${totals.families} families`)}
            title={L(`완성 ${totals.completed} / ${totals.families} 과`, `Completed ${totals.completed} of ${totals.families} families`)}
            onClick={() => {
              setCompleteOnly(only => !only);
              setOpenFamily(null);
              selectSpecies(null);
            }}>
            <span className="guide-total-unit"><TaxonomyTreeIcon /></span>
            <strong className="guide-total-num">{totals.completed}</strong>
            <span className="guide-total-sep" aria-hidden="true">/</span>
            <strong className="guide-total-den">{totals.families}</strong>
          </button>
        </div>}
      </header>
      {regionFamilies.length > 0 && <div ref={controls} className="guide-search-controls">
        <label className="guide-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" value={query}
            aria-label={L("도감 종·과 검색", "Search field guide species and families")}
            placeholder={L("종, 과, 영문명, 학명 검색", "Search species, family, or scientific names")}
            onChange={event => {
              setQuery(event.target.value);
              setOpenFamily(undefined);
              if (!isSplitDesktop && openSpecies) {
                setOpenSpecies(null);
              }
            }} />
        </label>
        <select className="guide-sort-select" value={sortOrder}
          aria-label={L("과 정렬", "Sort families")}
          onChange={event => {
            setSortOrder(event.target.value as (typeof sortOrders)[number]);
            setOpenFamily(undefined);
            selectSpecies(null);
          }}>
          {sortOrders.map(order => (
            <option key={order} value={order}>{sortLabels[order]}</option>
          ))}
        </select>
        {monthFilterEnabled && (
          <button
            type="button"
            className="list-month-badge"
            aria-label={L(`분포 지도 기간 ${monthBadgeLabel}, 설정 열기`, `Range map period ${monthBadgeLabel}, open settings`)}
            onClick={() => setGuideSettingsOpen(open => !open)}
          >
            {monthBadgeLabel}
          </button>
        )}
        <div ref={settingsRef} className="guide-settings">
          <button type="button" className="guide-settings-trigger"
            aria-haspopup="true" aria-expanded={guideSettingsOpen}
            aria-label={L("도감 보기 설정", "Field guide display settings")}
            title={L("도감 보기 설정", "Field guide display settings")}
            onClick={() => setGuideSettingsOpen(open => !open)}>
            <GuideSettingsIcon />
          </button>
          {guideSettingsOpen && (
            <div className="guide-settings-menu" role="group"
              aria-label={L("도감 보기 설정", "Field guide display settings")}>
              <label className="guide-settings-option">
                <input type="checkbox" checked={groupUnseen} onChange={event => {
                  setGroupUnseen(event.target.checked);
                  setOpenFamily(undefined);
                  selectSpecies(null);
                }} />
                <span>{L("미관찰과 따로 보기", "Separate unseen families")}</span>
              </label>
              <label className="guide-settings-option" data-disabled={!country || undefined}>
                <input type="checkbox" checked={!country || worldwide} disabled={!country} onChange={event => {
                  setWorldwide(event.target.checked);
                  setOpenFamily(undefined);
                  selectSpecies(null);
                }} />
                <span>{L("전 세계 관찰 기준", "Worldwide observations")}</span>
              </label>
              <label className="guide-settings-option">
                <input type="checkbox" checked={hideExtinct} onChange={event => {
                  setHideExtinct(event.target.checked);
                  setOpenFamily(undefined);
                  selectSpecies(null);
                }} />
                <span>{L("멸종 종 제외", "Exclude extinct species")}</span>
              </label>
              <label className="guide-settings-option">
                <input
                  type="checkbox"
                  checked={monthFilterEnabled}
                  onChange={event => setMonthFilterEnabled(event.target.checked)}
                />
                <span>{L("분포 지도 기간", "Range map period")}</span>
              </label>
              <div className="list-month-range">
                <select
                  className="list-month-select"
                  aria-label={L("시작 월", "Start month")}
                  value={rangeStartMonth}
                  onChange={event => {
                    setRangeStartMonth(Number(event.target.value));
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
                  onChange={event => {
                    setRangeEndMonth(Number(event.target.value));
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
        </div>
      </div>}
      {country && country !== "XX" && countryFreq === undefined && (
        <p className="guide-match-count guide-freq-loading" role="status">
          {L("출현 빈도 로딩 중…", "Loading regional frequency…")}
        </p>
      )}
      {regionFamilies.length > 0 && filtering && <p className="guide-match-count" role="status">
        {hasExtinctMatches
          ? L(`집계 대상 ${matchCount.toLocaleString(lang)}종 일치`, `${matchCount.toLocaleString(lang)} matching species counted`)
          : L(`${matchCount.toLocaleString(lang)}종 일치`, `${matchCount.toLocaleString(lang)} matching species`)}
      </p>}
      {country && regionLists === undefined
        ? <p>{L("지역 도감 준비 중…", "Loading regional field guide…")}</p>
        : country && region === undefined && !hasObservedFallback
          ? <p>{L("이 지역의 종 목록을 불러올 수 없습니다.", "The species checklist for this region is unavailable.")}</p>
          : !sections.length && <p>{filtering
            ? L("검색 및 필터 조건에 맞는 종이 없습니다.", "No species match your search and filters.")
            : completeOnly
            ? L("완성한 과가 없습니다.", "No completed families.")
            : L("표시할 과가 없습니다.", "No families to show.")}</p>}
    </>
  );

  return (
    <section ref={panel} className="guide-panel" data-species-open={hasOpenSpecies || undefined}
      data-split-open={splitOpen || undefined} aria-label={L("도감", "Field guide")}>
      <div className="guide-split">
        <div ref={splitListRef} className="guide-split-left">
          {headerMarkup}
          <div className="guide-split-list">
            {sectionsMarkup}
          </div>
        </div>
        {splitOpen && selectedSpeciesInfo && (
          <aside className="guide-split-detail" aria-label={selectedSpeciesName}>
            <button type="button" className="guide-split-close"
              aria-label={L("닫기", "Close")}
              onClick={() => selectSpecies(null)}>
              <X size={18} aria-hidden="true" />
            </button>
            <div ref={splitDetailBodyRef} className="guide-split-species-body">
              <div
                className="guide-species guide-split-species-card"
                data-seen={Boolean(selectedRecord)}
                data-extinct={extinctSpecies.has(selectedSpeciesInfo.species.code) || undefined}
                data-expanded="true"
              >
                {renderSpeciesDetailContent(
                  selectedSpeciesInfo.species,
                  selectedRecord,
                  "guide-record-" + selectedSpeciesInfo.species.code,
                  true,
                  expandedFamily !== selectedSpeciesInfo.family.index ? selectedFamilyTitle : undefined,
                )}
              </div>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
