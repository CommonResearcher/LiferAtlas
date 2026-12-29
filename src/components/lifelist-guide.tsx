import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Bird, ChevronDown, ExternalLink, Search } from "lucide-react";
import extinctSpeciesCodes from "../data/guide-extinct-species.json";
import { buildFamilyCatalog } from "../lib/species-lookup";
import { useFontScale } from "../lib/font-scale";
import { gbifBasemapTileUrl, gbifDensityTileUrl, gbifSpeciesUrl, loadGbifTaxonKey } from "../lib/gbif-range";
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
  "1": ["정주", "Sedentary"],
  "2": ["부분 이동", "Partially migratory"],
  "3": ["장거리 이동", "Long-distance migrant"],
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
  const measure = (value: number, unit: string) => `${value.toLocaleString(lang)} ${unit}`;
  const massLabel = mass === null ? null
    : mass >= 1000 ? `${(mass / 1000).toLocaleString(lang, { maximumFractionDigits: 1 })} kg`
      : `${Math.round(mass).toLocaleString(lang)} g`;
  return (
    <div className="guide-traits">
      <dl>
        {massLabel && <div><dt>{L("평균 체중", "Mean body mass")}</dt><dd>{massLabel}</dd></div>}
        {wing !== null && <div><dt>{L("날개 길이", "Wing length")}</dt><dd>{measure(wing, "mm")}</dd></div>}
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
      <figcaption className="guide-range-map-head">
        <span>{L("관찰 분포", "Distribution")}</span>
        {typeof taxonKey === "number" && (
          <a className="guide-observation-link" href={gbifSpeciesUrl(taxonKey)} target="_blank" rel="noopener noreferrer">
            <span>GBIF</span>
            <ExternalLink size={11} aria-hidden="true" />
          </a>
        )}
      </figcaption>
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
  const panel = useRef<HTMLElement>(null);
  const controls = useRef<HTMLDivElement>(null);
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

  useLayoutEffect(() => {
    const scroller = panel.current?.parentElement;
    if (openFamily == null || !activeCard.current || !scroller) return;
    return scrollCardToTop(scroller, activeCard.current, controls.current?.offsetHeight ?? 0);
  }, [openFamily, columns]);

  useLayoutEffect(() => {
    const card = activeSpeciesCard.current;
    const grid = card?.parentElement;
    if (!card || !grid) return;
    return scrollCardToTop(grid, card);
  }, [expandedFamily, openSpecies, columns]);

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
    <section ref={panel} className="guide-panel" aria-label={L("도감", "Field guide")}>
      <header className="guide-title">
        <h2>{onOpenRegion ? <button type="button" className="guide-region-trigger"
          aria-haspopup="dialog" aria-expanded={regionPickerOpen}
          title={L("지역 선택", "Select region")} onClick={onOpenRegion}>
          <span>{heading}</span><ChevronDown aria-hidden="true" />
        </button> : heading}</h2>
        {totals.species > 0 && <div className="guide-totals" aria-live="polite">
          <span aria-label={L(`관찰 ${totals.seen} / ${totals.species} 종`, `Seen ${totals.seen} of ${totals.species} species`)}>
            <strong>{totals.seen} / {totals.species}{isKo ? " 종" : " species"}</strong>
          </span>
          <button type="button" className="guide-complete-filter" aria-pressed={completeOnly}
            aria-label={L(`완성 ${totals.completed} / ${totals.families} 과`, `Completed ${totals.completed} of ${totals.families} families`)}
            onClick={() => {
              setCompleteOnly(only => !only);
              setOpenFamily(null);
              setOpenSpecies(null);
            }}>
            <strong>{totals.completed} / {totals.families}{isKo ? " 과" : " families"}</strong>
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
        <div className="guide-control-group" role="group" aria-label={L("과 정렬", "Sort families")}>
          {sortOrders.map(order => (
            <button key={order} type="button" aria-pressed={sortOrder === order}
              onClick={() => {
                setSortOrder(order);
                setOpenFamily(undefined);
                setOpenSpecies(null);
              }}>
              {sortLabels[order]}
            </button>
          ))}
        </div>
        <div className="guide-control-group guide-unseen-toggle">
          <button type="button" aria-pressed={groupUnseen}
            aria-label={L("미관찰 과를 아래에 따로 표시", "Group unseen families at the bottom")}
            onClick={() => {
              setGroupUnseen(grouped => !grouped);
              setOpenFamily(undefined);
              setOpenSpecies(null);
            }}>
            {L("미관찰", "Unseen")}
          </button>
        </div>
        {country && <div className="guide-control-group guide-worldwide">
          <button type="button" aria-pressed={worldwide}
            onClick={() => {
              setWorldwide(checked => !checked);
              setOpenFamily(undefined);
              setOpenSpecies(null);
            }}>
            {L("전세계", "Worldwide")}
          </button>
        </div>}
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
                                {speciesUrl && <a className="guide-observation-link" href={speciesUrl}
                                  target={mobileApp ? undefined : "_blank"} rel="noopener noreferrer">
                                  <span>{mobileApp ? L("멀린 종 페이지", "Merlin species page") : L("eBird 종 페이지", "eBird species page")}</span>
                                  <ExternalLink size={13} aria-hidden="true" />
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
