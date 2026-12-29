import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Bird, ChevronDown, ExternalLink, Search } from "lucide-react";
import extinctSpeciesCodes from "../data/guide-extinct-species.json";
import { buildFamilyCatalog } from "../lib/species-lookup";
import { useFontScale } from "../lib/font-scale";
import { gbifBasemapTileUrl, gbifDensityTileUrl, loadGbifTaxonKey } from "../lib/gbif-range";
import { useLang } from "../lib/i18n";
import { countryName } from "../lib/region-coords";
import { loadBirdPhoto } from "./bird-board";
import { loadStickerDict, stickerUrlsForCode, type StickerDict } from "./bird-stickers";
import type { SummarySpecies } from "./lifelist-summary";

const catalog = buildFamilyCatalog();
const extinctSpecies = new Set(extinctSpeciesCodes);
const sortOrders = ["taxonomy", "completion", "observation"] as const;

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

function GuideSticker({ dict, code }: { dict: StickerDict | null; code: string }) {
  const urls = dict && stickerUrlsForCode(dict, code);
  const [attempt, setAttempt] = useState(0);

  return urls && attempt < 2 ? (
    <img src={attempt === 0 ? urls.cdnUrl : urls.rawUrl} alt="" loading="lazy" decoding="async"
      referrerPolicy="no-referrer" onError={() => setAttempt(prev => prev + 1)} />
  ) : <Bird aria-hidden="true" />;
}

type ExpandPhoto = (image: { name: string; src: string; original?: string }) => void;
type SpeciesTraits = [
  mass: number | null,
  wing: number | null,
  food: string | null,
  lifestyle: string | null,
  habitat: string | null,
  migration: string | null,
];

const habitatNames: Record<string, string> = {
  Forest: "산림",
  Shrubland: "관목지",
  Woodland: "성긴 숲",
  Grassland: "초지",
  Wetland: "습지",
  Marine: "해양",
  Rock: "암석지",
  "Human Modified": "인공 환경",
  Coastal: "해안",
  Riverine: "하천",
  Desert: "사막",
};

const foodLabels: Record<string, [string, string]> = {
  "Aquatic predator": ["수생 동물", "Aquatic animals"],
  Frugivore: ["과일", "Fruit"],
  Granivore: ["씨앗·견과류", "Seeds and nuts"],
  "Herbivore aquatic": ["수생 식물", "Aquatic plants"],
  "Herbivore terrestrial": ["육상 식물", "Terrestrial plants"],
  Invertivore: ["무척추동물", "Invertebrates"],
  Nectarivore: ["꽃꿀", "Nectar"],
  Omnivore: ["잡식", "Omnivorous"],
  Scavenger: ["사체·먹이 찌꺼기", "Carrion and scraps"],
  Vertivore: ["육상 척추동물", "Terrestrial vertebrates"],
};

const lifestyleLabels: Record<string, [string, string]> = {
  Aerial: ["비행 중 먹이활동", "Forages in flight"],
  Aquatic: ["물 위·물속에서 활동", "Active on or in water"],
  Generalist: ["다양한 방식으로 활동", "Generalist"],
  Insessorial: ["나뭇가지 등에 앉아 활동", "Perches above ground"],
  Terrestrial: ["땅 위에서 활동", "Active on the ground"],
};

const migrationLabels: Record<string, [string, string]> = {
  "1": ["텃새", "Sedentary"],
  "2": ["부분철새", "Partially migratory"],
  "3": ["장거리철새", "Long-distance migrant"],
};

function GuideTraits({ code }: { code: string }) {
  const { L, lang, isKo } = useLang();
  const [traits, setTraits] = useState<SpeciesTraits | null>();
  useEffect(() => {
    let active = true;
    import("../data/species-traits.json").then(({ default: data }) => {
      if (active) setTraits((data as unknown as Record<string, SpeciesTraits>)[code] ?? null);
    }).catch(() => {
      if (active) setTraits(null);
    });
    return () => { active = false; };
  }, [code]);

  if (!traits) return <p className="guide-trait-status" role="status">{traits === undefined
    ? L("종 정보 불러오는 중…", "Loading species traits…")
    : L("종 정보 없음", "Species traits unavailable")}</p>;

  const [mass, wing, food, lifestyle, habitat, migration] = traits;
  const traitLabel = (value: string | null, labels: Record<string, [string, string]>) => {
    const label = value ? labels[value] : undefined;
    return label ? L(...label) : undefined;
  };
  const foodLabel = traitLabel(food, foodLabels);
  const lifestyleLabel = traitLabel(lifestyle, lifestyleLabels);
  const migrationLabel = traitLabel(migration, migrationLabels);
  const wingLabel = wing === null ? null
    : `${(wing / 10).toLocaleString(lang, { maximumFractionDigits: 1 })} cm`;
  const massLabel = mass === null ? null
    : mass >= 1000 ? `${(mass / 1000).toLocaleString(lang, { maximumFractionDigits: 1 })} kg`
      : `${Math.round(mass).toLocaleString(lang)} g`;
  return (
    <div className="guide-traits">
      <dl>
        {massLabel && <div><dt>{L("평균 체중", "Mean body mass")}</dt><dd>{massLabel}</dd></div>}
        {wingLabel && <div><dt>{L("날개 길이", "Wing length")}</dt><dd>{wingLabel}</dd></div>}
        {foodLabel && <div><dt>{L("먹이", "Diet")}</dt><dd>{foodLabel}</dd></div>}
        {lifestyleLabel && <div><dt>{L("활동 방식", "Lifestyle")}</dt><dd>{lifestyleLabel}</dd></div>}
        {habitat && <div><dt>{L("주요 서식지", "Primary habitat")}</dt><dd>{isKo ? habitatNames[habitat] ?? habitat : habitat}</dd></div>}
        {migrationLabel && <div><dt>{L("이동 유형", "Migration")}</dt><dd>{migrationLabel}</dd></div>}
      </dl>
    </div>
  );
}

function GuidePhoto({ name, english, scientific, expandPhoto }: {
  name: string;
  english: string;
  scientific?: string;
  expandPhoto: ExpandPhoto;
}) {
  const { L } = useLang();
  const [photo, setPhoto] = useState<Awaited<ReturnType<typeof loadBirdPhoto>>>();
  useEffect(() => {
    let active = true;
    void loadBirdPhoto({ name, english, scientific }).then(result => {
      if (active) setPhoto(result);
    });
    return () => { active = false; };
  }, [name, english, scientific]);

  return (
    <figure className="guide-reference-photo">
      {photo ? <button type="button" aria-haspopup="dialog" aria-label={L(`${name} 사진 확대`, `Enlarge ${name} photo`)}
        onClick={() => expandPhoto({ name, src: photo.src, original: photo.original })}>
        <img src={photo.src} alt="" referrerPolicy="no-referrer" onError={() => setPhoto(null)} />
      </button> : <span role="status">{photo === undefined
        ? L("사진 불러오는 중…", "Loading photo…")
        : L("사진 없음", "Photo unavailable")}</span>}
    </figure>
  );
}

function EbirdIcon() {
  return (
    <svg viewBox="0 0 48 28" aria-hidden="true">
      <rect x=".75" y=".75" width="46.5" height="26.5" rx="6.5" fill="#fff" stroke="#d7dfe6" strokeWidth="1.5" />
      <text x="24" y="18.6" textAnchor="middle" fontFamily="Source Sans 3, Arial, sans-serif" fontWeight="700" fontSize="14.5" letterSpacing="-0.4">
        <tspan fill="#388e47">e</tspan>
        <tspan fill="#231f20">Bird</tspan>
      </text>
    </svg>
  );
}

function MerlinIcon() {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <rect x="2" y="2" width="96" height="96" rx="22" fill="#fff" stroke="#d7dfe6" strokeWidth="3.5" />
      <polygon points="28,31 54,31 44,44" fill="#f7cf00" />
      <path d="M68 41 L82 32.5 L72 44 Z" fill="#c91f25" />
      <polygon points="81,31.5 94,35 81,35.5" fill="#231f20" />
      <path
        d="M7 29.5 L64 29.5 C67.5 26.8 72 26 76.5 27.4 L82.5 31.5 L67 41.5 C65 43.2 65 46 65 50 L65 76 C50 76 43 66 43 53 L43 42 C43 35.5 47 32 53 32 L12 32 C9 32 7.5 31 7 29.5 Z"
        fill="#231f20"
      />
      <path d="M70 27.3 C74.8 25.8 79.6 27.5 82.8 31.3 L74.5 31.3 Z" fill="#c91f25" />
      <path d="M48 40 C48 38.5 49.5 38 51 39 L60 45.5 L60 55 L49.5 48 C48.3 47.2 48 46 48 44.5 Z" fill="#fff" />
      <path d="M82 31.8 L66.8 41.6 C65.4 42.6 65 44.5 65 47" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M65 37 L72.5 32.5" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="76.5" cy="31.5" r="1.6" fill="#fff" />
    </svg>
  );
}

function GuideSettingsIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65a.5.5 0 0 0 .12-.64l-2-3.46a.5.5 0 0 0-.61-.22l-2.49 1a7.3 7.3 0 0 0-1.69-.98l-.38-2.65A.49.49 0 0 0 14 2h-4a.49.49 0 0 0-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1a.49.49 0 0 0-.61.22l-2 3.46a.49.49 0 0 0 .12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65a.5.5 0 0 0-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.23.09.49 0 .61-.22l2-3.46a.49.49 0 0 0-.12-.64l-2.11-1.65zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"
      />
    </svg>
  );
}

function GuideRangeMap({ name, scientific }: { name: string; scientific?: string }) {
  const { L } = useLang();
  const [taxonKey, setTaxonKey] = useState<number | null>();
  const [leftEmpty, setLeftEmpty] = useState(false);
  const [rightEmpty, setRightEmpty] = useState(false);
  const [basemapFailed, setBasemapFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setTaxonKey(undefined);
    setLeftEmpty(false);
    setRightEmpty(false);
    setBasemapFailed(false);
    void loadGbifTaxonKey(scientific).then(key => {
      if (active) setTaxonKey(key);
    });
    return () => { active = false; };
  }, [scientific]);

  return (
    <figure className="guide-range-map">
      <div className="guide-range-map-frame">
        {typeof taxonKey === "number" && !basemapFailed ? (
          <>
            <div className="guide-range-map-layer" aria-hidden="true">
              <img src={gbifBasemapTileUrl(0)} alt="" loading="lazy" decoding="async"
                referrerPolicy="no-referrer" onError={() => setBasemapFailed(true)} />
              <img src={gbifBasemapTileUrl(1)} alt="" loading="lazy" decoding="async"
                referrerPolicy="no-referrer" onError={() => setBasemapFailed(true)} />
            </div>
            <div className="guide-range-map-layer" role="img"
              aria-label={L(`${name} GBIF 관찰 분포 지도`, `${name} GBIF occurrence distribution map`)}>
              {!leftEmpty
                ? <img src={gbifDensityTileUrl(taxonKey, 0)} alt="" loading="lazy" decoding="async"
                    referrerPolicy="no-referrer" onError={() => setLeftEmpty(true)} />
                : <span aria-hidden="true" />}
              {!rightEmpty
                ? <img src={gbifDensityTileUrl(taxonKey, 1)} alt="" loading="lazy" decoding="async"
                    referrerPolicy="no-referrer" onError={() => setRightEmpty(true)} />
                : <span aria-hidden="true" />}
            </div>
          </>
        ) : (
          <span className="guide-range-map-status" role="status">
            {taxonKey === undefined
              ? L("분포 지도 불러오는 중…", "Loading distribution map…")
              : L("분포 지도 없음", "Distribution map unavailable")}
          </span>
        )}
      </div>
    </figure>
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
  const [barMetrics, setBarMetrics] = useState({ closedWidth: 0, openWidth: 0, digitWidth: 8 });
  const [regionLists, setRegionLists] = useState<Record<string, string> | null>();
  const [openFamily, setOpenFamily] = useState<number | null>();
  const [openSpecies, setOpenSpecies] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<(typeof sortOrders)[number]>("taxonomy");
  const [groupUnseen, setGroupUnseen] = useState(false);
  const [worldwide, setWorldwide] = useState(false);
  const [completeOnly, setCompleteOnly] = useState(false);
  const [guideSettingsOpen, setGuideSettingsOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const activeCard = useRef<HTMLElement>(null);
  const activeSpeciesCard = useRef<HTMLLIElement>(null);
  const columns = useSyncExternalStore(subscribeToGuideWidth, guideColumns, () => 2);
  const expandedColumns = columns % 2 === 0 ? 2 : 3;
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(lang, {
    dateStyle: "medium", timeZone: "UTC",
  }), [lang]);
  const displayDate = (value?: string) => {
    if (!value) return L("기록 없음", "Unavailable");
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? dateFormat.format(parsed) : value;
  };
  const checklistUrl = (subId?: string) => subId && /^S[0-9]+$/i.test(subId)
    ? "https://ebird.org/checklist/" + subId : undefined;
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
  const regionFamilies = useMemo(() => {
    if (country && region === undefined) return [];
    const regionalCodes = country ? new Set((region ?? "").split(" ")) : null;
    if (regionalCodes) {
      for (const item of items) {
        if (item.code) regionalCodes.add(item.code);
      }
    }

    return catalog.flatMap(family => {
      const species = regionalCodes ? family.species.filter(bird => regionalCodes.has(bird.code)) : family.species;
      if (!species.length) return [];
      const eligible = species.filter(bird => !extinctSpecies.has(bird.code));
      const count = eligible.filter(bird => seen.has(bird.code)).length;
      const total = eligible.length;
      return [{ ...family, species, count, total, complete: total > 0 && count === total }];
    });
  }, [country, items, region, seen]);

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
    const matches = filtering ? family.species.filter(species =>
      [species.korean, species.english, species.scientific]
        .some(name => name && normalizeSearch(name).includes(searchTerm)),
    ) : family.species;
    return matches.length ? [{ ...family, matches }] : [];
  }), [regionFamilies, completeOnly, filtering, searchTerm]);
  const matchCount = visibleFamilies.reduce((count, family) =>
    count + family.matches.filter(species => !extinctSpecies.has(species.code)).length, 0);
  const hasExtinctMatches = filtering && visibleFamilies.some(family =>
    family.matches.some(species => extinctSpecies.has(species.code)));
  const expandedFamily = openFamily === undefined && searchTerm && visibleFamilies.length === 1
    ? visibleFamilies[0].index : openFamily;
  const hasOpenSpecies = Boolean(openSpecies && expandedFamily != null);
  const livingFamilies = visibleFamilies.filter(family => family.total > 0);
  const hasLivingFamilies = livingFamilies.length > 0;
  const latestFirstSeen = (family: (typeof livingFamilies)[number]) =>
    family.species.reduce((latest, species) => {
      const date = extinctSpecies.has(species.code) ? undefined : seen.get(species.code)?.date;
      return date && date > latest ? date : latest;
    }, "");
  if (sortOrder === "completion") {
    livingFamilies.sort((a, b) => {
      const remainingA = a.total - a.count;
      const remainingB = b.total - b.count;
      return remainingA - remainingB
        || b.total - a.total
        || a.index - b.index;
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

  useEffect(() => {
    if (!country || regionLists !== undefined) return;
    let active = true;
    import("../data/guide-regions.json")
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
    const scroller = panel.current?.parentElement;
    const card = openSpecies ? activeSpeciesCard.current : null;
    const grid = card?.parentElement;
    if (card && grid) {
      const cleanGrid = scrollCardToTop(grid, card);
      const cleanOuter = scroller ? scrollCardToTop(scroller, card) : undefined;
      return () => {
        cleanGrid();
        cleanOuter?.();
      };
    }
    if (openFamily == null || !activeCard.current || !scroller) return;
    return scrollCardToTop(scroller, activeCard.current, controls.current?.offsetHeight ?? 0);
  }, [expandedFamily, openFamily, openSpecies, columns]);

  useLayoutEffect(() => {
    const root = panel.current;
    if (!root || !hasLivingFamilies) return;
    const measure = () => {
      const closedTotal = root.querySelector<HTMLElement>('.guide-family[data-open="false"] .guide-family-progress-total');
      const openTotal = root.querySelector<HTMLElement>('.guide-family[data-open="true"] .guide-family-progress-total');
      const closedBar = closedTotal?.closest<HTMLElement>(".guide-family-progress") ?? null;
      const openBar = openTotal?.closest<HTMLElement>(".guide-family-progress") ?? null;
      const sampleTotal = closedTotal ?? openTotal;
      const sampleBar = closedBar ?? openBar;
      if (!sampleBar) return;
      const totalText = sampleTotal?.textContent ?? "";
      const measuredDigit = sampleTotal && totalText.length
        ? sampleTotal.getBoundingClientRect().width / totalText.length
        : Number.parseFloat(getComputedStyle(sampleBar).fontSize) * 0.62;
      const next = {
        closedWidth: closedBar?.clientWidth ?? 0,
        openWidth: openBar?.clientWidth ?? 0,
        digitWidth: measuredDigit > 0 ? measuredDigit : 8,
      };
      setBarMetrics(prev =>
        prev.closedWidth === next.closedWidth &&
        prev.openWidth === next.openWidth &&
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
  }, [columns, expandedFamily, fontScale, hasLivingFamilies]);

  const heading = country
    ? L(`${countryName(country, lang)} 도감`, `${countryName(country, lang)} field guide`)
    : L("전 세계 도감", "Worldwide field guide");

  return (
    <section ref={panel} className="guide-panel" data-species-open={hasOpenSpecies || undefined} aria-label={L("도감", "Field guide")}>
      <header className="guide-title">
        <h2>{onOpenRegion ? <button type="button" className="guide-region-trigger"
          aria-haspopup="dialog" aria-expanded={regionPickerOpen}
          title={L("지역 선택", "Select region")} onClick={onOpenRegion}>
          <span>{heading}</span><ChevronDown aria-hidden="true" />
        </button> : heading}</h2>
        {totals.species > 0 && <div className="guide-totals" aria-live="polite">
          <span className="guide-total-row"
            aria-label={L(`관찰 ${totals.seen} / ${totals.species} 종`, `Seen ${totals.seen} of ${totals.species} species`)}>
            <strong className="guide-total-num">{totals.seen}</strong>
            <span className="guide-total-sep" aria-hidden="true">/</span>
            <strong className="guide-total-den">{totals.species}</strong>
            <span className="guide-total-unit">{isKo ? "종" : "species"}</span>
          </span>
          <button type="button" className="guide-total-row guide-complete-filter" aria-pressed={completeOnly}
            aria-label={L(`완성 ${totals.completed} / ${totals.families} 과`, `Completed ${totals.completed} of ${totals.families} families`)}
            onClick={() => {
              setCompleteOnly(only => !only);
              setOpenFamily(null);
              setOpenSpecies(null);
            }}>
            <strong className="guide-total-num">{totals.completed}</strong>
            <span className="guide-total-sep" aria-hidden="true">/</span>
            <strong className="guide-total-den">{totals.families}</strong>
            <span className="guide-total-unit">{isKo ? "과" : "families"}</span>
          </button>
        </div>}
      </header>
      {regionFamilies.length > 0 && <div ref={controls} className="guide-search-controls">
        <label className="guide-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" value={query}
            aria-label={L("도감 종 검색", "Search field guide species")}
            placeholder={L("한국어명, 영문명, 학명 검색", "Search Korean, English or scientific names")}
            onChange={event => {
              setQuery(event.target.value);
              setOpenFamily(undefined);
              setOpenSpecies(null);
            }} />
        </label>
        <select className="guide-sort-select" value={sortOrder}
          aria-label={L("과 정렬", "Sort families")}
          onChange={event => {
            setSortOrder(event.target.value as (typeof sortOrders)[number]);
            setOpenFamily(undefined);
            setOpenSpecies(null);
          }}>
          {sortOrders.map(order => (
            <option key={order} value={order}>{sortLabels[order]}</option>
          ))}
        </select>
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
                  setOpenSpecies(null);
                }} />
                <span>{L("미관찰종 따로 보기", "Separate unseen families")}</span>
              </label>
              <label className="guide-settings-option" data-disabled={!country || undefined}>
                <input type="checkbox" checked={!country || worldwide} disabled={!country} onChange={event => {
                  setWorldwide(event.target.checked);
                  setOpenFamily(undefined);
                  setOpenSpecies(null);
                }} />
                <span>{L("전세계 관찰 기준", "Worldwide observations")}</span>
              </label>
            </div>
          )}
        </div>
      </div>}
      {regionFamilies.length > 0 && filtering && <p className="guide-match-count" role="status">
        {hasExtinctMatches
          ? L(`집계 대상 ${matchCount.toLocaleString(lang)}종 일치`, `${matchCount.toLocaleString(lang)} matching species counted`)
          : L(`${matchCount.toLocaleString(lang)}종 일치`, `${matchCount.toLocaleString(lang)} matching species`)}
      </p>}
      {country && regionLists === undefined
        ? <p>{L("지역 도감 준비 중…", "Loading regional field guide…")}</p>
        : country && region === undefined
          ? <p>{L("이 지역의 종 목록을 불러올 수 없습니다.", "The species checklist for this region is unavailable.")}</p>
          : !sections.length && <p>{filtering
            ? L("검색 및 필터 조건에 맞는 종이 없습니다.", "No species match your search and filters.")
            : completeOnly
            ? L("완성한 과가 없습니다.", "No completed families.")
            : L("표시할 과가 없습니다.", "No families to show.")}</p>}
      {sections.map(({ key, heading, families }) => {
        const orderedFamilies = [...families];
        const openIndex = orderedFamilies.findIndex(family => family.index === expandedFamily);
        if (openIndex >= 0 && sortOrder === "taxonomy") {
          const lastStartInRow = Math.floor(openIndex / columns) * columns + columns - expandedColumns;
          // Move the card ahead of its left neighbours if it would wrap to the next row.
          const start = Math.min(openIndex, lastStartInRow);
          const [expanded] = orderedFamilies.splice(openIndex, 1);
          orderedFamilies.splice(start, 0, expanded);
        }
        return (
          <div key={key} className="guide-family-section" data-section={key}>
            {heading && <h3>{heading}</h3>}
            <div className="guide-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {orderedFamilies.map(family => {
                const open = expandedFamily === family.index;
                const title = (isKo && family.korean) || family.english;
                const { count, total, complete } = family;
                const filledPercent = total ? 100 * count / total : 0;
                const countDigits = String(count).length;
                const totalDigits = String(total).length;
                const labelDigits = countDigits + totalDigits;
                const barWidth = open ? barMetrics.openWidth : barMetrics.closedWidth;
                const fitsInside = barWidth > 0
                  ? (barWidth * count / total) >= countDigits * barMetrics.digitWidth + 13
                  : filledPercent >= countDigits * 7 + 8;
                const countPosition = fitsInside
                  ? { insetInlineEnd: `max(calc(${100 - filledPercent}% + 5px), calc(${totalDigits}ch + 16px))` }
                  : { insetInlineStart: `min(calc(${filledPercent}% + 5px), calc(100% - ${labelDigits}ch - 16px))` };
                const coverPool = total > 0
                  ? family.species.filter(species => !extinctSpecies.has(species.code))
                  : family.species;
                const coverLimit = Math.min(7, 3 + Math.max(0, Math.ceil(Math.log2(coverPool.length / 6))));
                const coverCount = Math.min(coverLimit, coverPool.length);
                const proportionalSeen = total > 0 ? Math.round(coverCount * count / total) : 0;
                const seenSlots = count > 0 && !complete
                  ? Math.min(coverCount - 1, Math.max(1, proportionalSeen)) : proportionalSeen;
                const covers = open ? [] : [
                  ...pickCoverSpecies(coverPool.filter(species => total > 0 && seen.has(species.code)), seenSlots, dict)
                    .map(species => ({ code: species.code, observed: true })),
                  ...pickCoverSpecies(coverPool.filter(species => total === 0 || !seen.has(species.code)), coverCount - seenSlots, dict)
                    .map(species => ({ code: species.code, observed: false })),
                ];
                const detailId = "guide-family-" + family.index;
                const details = open ? [...family.matches] : [];
                const activeIndex = details.findIndex(species => species.code === openSpecies);
                if (activeIndex >= 0) {
                  const [active] = details.splice(activeIndex, 1);
                  details.splice(activeIndex - activeIndex % 3, 0, active);
                }
                return (
                  <article key={family.index} className="guide-family" data-open={open} data-complete={complete}
                    data-species-open={(open && Boolean(openSpecies)) || undefined}
                    style={open ? { gridColumn: `span ${expandedColumns}` } : undefined}
                    ref={open ? activeCard : undefined}>
                    <button type="button" className="guide-family-toggle" aria-expanded={open}
                      aria-controls={open ? detailId : undefined}
                      onClick={() => {
                        setOpenFamily(open ? null : family.index);
                        setOpenSpecies(null);
                      }}>
                      {!open && <span className="guide-cover" aria-hidden="true"
                        style={{ gridTemplateColumns: `repeat(${Math.max(1, coverCount)}, minmax(0, 1fr))` }}>
                        {covers.map(({ code, observed }) => (
                          <span key={code} className="guide-cover-sticker" data-seen={observed}>
                            <GuideSticker dict={dict} code={code} />
                          </span>
                        ))}
                      </span>}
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
                    </button>
                    {open && <ul id={detailId} className="guide-species-grid" aria-label={title} tabIndex={0}>
                      {details.map(species => {
                        const record = seen.get(species.code);
                        const expanded = openSpecies === species.code;
                        const name = (isKo && species.korean) || species.english;
                        const recordId = "guide-record-" + species.code;
                        const sticker = <GuideSticker dict={dict} code={species.code} />;
                        const firstYear = record?.date?.match(/^(\d{4})-/)?.[1];
                        const place = record?.loc || record?.countryLabel;
                        const locationUrl = record?.locId && /^L[0-9]+$/i.test(record.locId)
                          ? "https://ebird.org/hotspot/" + record.locId : undefined;
                        const firstChecklist = checklistUrl(record?.subId);
                        const speciesUrl = record?.url || (species.code
                          ? (mobileApp ? "https://merlinbirds.org/species/" : "https://ebird.org/species/") + species.code
                          : undefined);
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
                          <li key={species.code} className="guide-species" data-seen={Boolean(record)} data-expanded={expanded}
                            ref={expanded ? activeSpeciesCard : undefined}>
                            <div className="guide-species-card">
                              <button type="button" className="guide-species-art guide-species-button"
                                aria-label={record
                                  ? L(`${name} 관찰 기록`, `${name} observation details`)
                                  : L(`${name} 종 정보`, `${name} species details`)}
                                aria-expanded={expanded} aria-controls={expanded ? recordId : undefined}
                                onClick={() => setOpenSpecies(expanded ? null : species.code)}>
                                {sticker}
                              </button>
                              {!expanded && names}
                            </div>
                            {expanded && <div id={recordId} className="guide-observation">
                              <div className="guide-observation-heading">
                                <div className="guide-observation-name">{names}</div>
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
                              {record && <dl>
                                <div className="guide-observation-date">
                                  <dt>{L("관찰 일자 :", "Observation date:")}</dt>
                                  <dd>{firstChecklist
                                    ? <a className="guide-observation-link" href={firstChecklist} target="_blank" rel="noopener noreferrer">
                                      <span>{displayDate(record.date)}</span><ExternalLink size={13} aria-hidden="true" />
                                    </a>
                                    : displayDate(record.date)}</dd>
                                </div>
                                <div className="guide-observation-location">
                                  <dt>{L("관찰 장소 :", "Location:")}</dt>
                                  <dd title={place}>{place && locationUrl
                                    ? <a className="guide-observation-link" href={locationUrl} target="_blank" rel="noopener noreferrer">
                                      <span>{place}</span><ExternalLink size={13} aria-hidden="true" />
                                    </a>
                                    : place || L("기록 없음", "Unavailable")}</dd>
                                </div>
                              </dl>}
                            </div>}
                            {expanded && <div className="guide-reference-row">
                              <GuidePhoto name={name} english={species.english} scientific={species.scientific} expandPhoto={expandPhoto} />
                              <div className="guide-observation guide-reference-details">
                                <GuideTraits code={species.code} />
                                {speciesUrl && <a className="guide-species-brand-link" href={speciesUrl}
                                  target={mobileApp ? undefined : "_blank"} rel="noopener noreferrer"
                                  aria-label={mobileApp ? L("멀린 종 페이지", "Merlin species page") : L("eBird 종 페이지", "eBird species page")}
                                  title={mobileApp ? L("멀린 종 페이지", "Merlin species page") : L("eBird 종 페이지", "eBird species page")}>
                                  {mobileApp ? <MerlinIcon /> : <EbirdIcon />}
                                </a>}
                              </div>
                            </div>}
                            {expanded && <GuideRangeMap name={name} scientific={species.scientific} />}
                          </li>
                        );
                      })}
                    </ul>}
                  </article>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}
