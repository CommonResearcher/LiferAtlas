import { useEffect, useState } from "react";
import { Bird } from "lucide-react";
import {
  gbifBasemapTileUrl,
  gbifDensityTileUrl,
  gbifMonthlyTileUrl,
  isGbifMonthFiltered,
  loadGbifTaxonKey,
  type GbifMonthRange,
} from "../lib/gbif-range";
import { useLang } from "../lib/i18n";
import { loadBirdPhoto } from "./bird-board";
import { stickerUrlsForCode, type StickerDict } from "./bird-stickers";

export type ExpandPhoto = (image: { name: string; src: string; original?: string; sticker?: boolean }) => void;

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

export function checklistUrl(subId?: string) {
  return subId && /^S[0-9]+$/i.test(subId) ? "https://ebird.org/checklist/" + subId : undefined;
}

export function formatObservationDate(value: string | undefined, lang: string, fallback: string) {
  if (!value) return fallback;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeZone: "UTC" }).format(parsed)
    : value;
}

export function SpeciesStickerArt({ dict, code }: { dict: StickerDict | null; code?: string }) {
  const urls = dict && code ? stickerUrlsForCode(dict, code) : null;
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setAttempt(0);
  }, [code]);

  return urls && attempt < 2 ? (
    <img src={attempt === 0 ? urls.cdnUrl : urls.rawUrl} alt="" loading="lazy" decoding="async"
      referrerPolicy="no-referrer" onError={() => setAttempt(prev => prev + 1)} />
  ) : <Bird aria-hidden="true" />;
}

export function GuideTraits({ code }: { code?: string }) {
  const { L, lang, isKo } = useLang();
  const [traits, setTraits] = useState<SpeciesTraits | null>();
  useEffect(() => {
    if (!code) {
      setTraits(null);
      return;
    }
    let active = true;
    setTraits(undefined);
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

export function GuidePhoto({ name, english, scientific, expandPhoto }: {
  name: string;
  english: string;
  scientific?: string;
  expandPhoto: ExpandPhoto;
}) {
  const { L } = useLang();
  const [photo, setPhoto] = useState<Awaited<ReturnType<typeof loadBirdPhoto>>>();
  useEffect(() => {
    let active = true;
    setPhoto(undefined);
    void loadBirdPhoto({ name, english, scientific }).then(result => {
      if (active) setPhoto(result);
    });
    return () => { active = false; };
  }, [name, english, scientific]);

  return (
    <figure className="guide-reference-photo">
      {photo ? <button type="button" aria-haspopup="dialog" aria-label={L(`${name} 사진 확대`, `Enlarge ${name} photo`)}
        onClick={() => expandPhoto({ name, src: photo.src, original: photo.original })}>
        <img src={photo.src} alt="" decoding="async" referrerPolicy="no-referrer" onError={() => setPhoto(null)} />
      </button> : <span role="status">{photo === undefined
        ? L("사진 불러오는 중…", "Loading photo…")
        : L("사진 없음", "Photo unavailable")}</span>}
    </figure>
  );
}

export function EbirdIcon() {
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

export function MerlinIcon() {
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

export function GuideSettingsIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65a.5.5 0 0 0 .12-.64l-2-3.46a.5.5 0 0 0-.61-.22l-2.49 1a7.3 7.3 0 0 0-1.69-.98l-.38-2.65A.49.49 0 0 0 14 2h-4a.49.49 0 0 0-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1a.49.49 0 0 0-.61.22l-2 3.46a.49.49 0 0 0 .12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65a.5.5 0 0 0-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.23.09.49 0 .61-.22l2-3.46a.49.49 0 0 0-.12-.64l-2.11-1.65zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"
      />
    </svg>
  );
}

export function SpeciesCountIcon() {
  return (
    <svg className="species-count-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M6.8 21.69A11 11 0 1 1 15 22.58l-4.7-7.78c-.9-1.4 0-3.1 1.8-2.9 2.5.3 5.7 1.1 9.1 1.9-3-1.7-5.6-3.1-7.4-4.2-1.4-.9-2.2-3.4-4.6-3.4-2.8 0-3.9 3-3.5 6.5.3 3.1 1.6 5.9 1.1 8.99Z"
      />
    </svg>
  );
}

export function RegionGlobeIcon() {
  return (
    <svg className="region-globe-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22Zm-1.8 3.2c1.6-.2 3.3 0 4.4.4.6.2.6 1-.1 1.4-.8.5-.9 1.2-.2 1.8.6.5.4 1.3-.4 1.5-1 .2-2.2-.3-3.1.3-.7.5-.5 1.4.4 1.7 1.2.4 2.7.2 4 .8 1.5.7 2.2 2.2 1.8 3.9-.4 1.8-1.8 3.5-3.9 4.5-.5.2-1-.1-1-.7 0-1.2-.2-2.5-.9-3.6-.6-1-1.6-1.8-1.9-2.9-.2-.8-.9-1.2-1.8-1.4-1.5-.4-2.4-1.7-2.2-3.3.2-2.3 2.1-4.1 4.9-4.4Z"
      />
    </svg>
  );
}

export function TaxonomyTreeIcon() {
  return (
    <svg
      className="taxonomy-tree-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <path d="M2.5 12h4.5M7 6.5v11M7 6.5h6.5M7 17.5h6.5M13.5 3.5v6M13.5 14.5v6M13.5 3.5h8M13.5 9.5h8M13.5 14.5h8M13.5 20.5h8" />
    </svg>
  );
}

export function FilterBarsIcon() {
  return (
    <svg className="filter-bars-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="4.5" width="20" height="2.8" fill="currentColor" />
      <rect x="6" y="10.6" width="12" height="2.8" fill="currentColor" />
      <rect x="10" y="16.7" width="4" height="2.8" fill="currentColor" />
    </svg>
  );
}

const MONTHLY_TILES: readonly { x: 0 | 1 | 2 | 3; y: 0 | 1 }[] = [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 },
  { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 },
];

function waitAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function GuideRangeMap({ name, scientific, monthRange }: {
  name: string;
  scientific?: string;
  monthRange?: GbifMonthRange | null;
}) {
  const { L } = useLang();
  const [taxonKey, setTaxonKey] = useState<number | null>();
  const [emptyTiles, setEmptyTiles] = useState<Set<string>>(() => new Set());
  const [monthlyTileUrls, setMonthlyTileUrls] = useState<Record<string, string>>({});
  const [basemapFailed, setBasemapFailed] = useState(false);

  const monthly = Boolean(monthRange && isGbifMonthFiltered(monthRange));
  const rangeStart = monthly && monthRange ? monthRange.start : 0;
  const rangeEnd = monthly && monthRange ? monthRange.end : 0;
  const rangeKey = monthly ? `${rangeStart}-${rangeEnd}` : "all";

  useEffect(() => {
    let active = true;
    setTaxonKey(undefined);
    setEmptyTiles(new Set());
    setBasemapFailed(false);
    void loadGbifTaxonKey(scientific).then(key => {
      if (active) setTaxonKey(key);
    });
    return () => { active = false; };
  }, [scientific]);

  useEffect(() => {
    setEmptyTiles(new Set());
  }, [taxonKey, rangeKey]);

  useEffect(() => {
    if (!monthly || typeof taxonKey !== "number") {
      setMonthlyTileUrls({});
      return;
    }
    const controller = new AbortController();
    const createdUrls: string[] = [];
    const activeRange: GbifMonthRange = { start: rangeStart, end: rangeEnd };
    setMonthlyTileUrls({});

    const fetchTile = async (x: 0 | 1 | 2 | 3, y: 0 | 1) => {
      const tileKey = `${taxonKey}-${rangeKey}-${x}-${y}`;
      const url = gbifMonthlyTileUrl(taxonKey, x, y, activeRange);
      for (let attempt = 0; attempt < 2; attempt++) {
        if (controller.signal.aborted) return;
        try {
          const res = await fetch(url, { signal: controller.signal });
          if (res.status === 200) {
            const blob = await res.blob();
            if (controller.signal.aborted) return;
            const blobUrl = URL.createObjectURL(blob);
            createdUrls.push(blobUrl);
            setMonthlyTileUrls(prev => ({ ...prev, [tileKey]: blobUrl }));
            return;
          }
          if ((res.status === 503 || res.status === 429) && attempt === 0) {
            const keepGoing = await waitAbortable(600, controller.signal);
            if (!keepGoing) return;
            continue;
          }
          return;
        } catch {
          return;
        }
      }
    };

    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < MONTHLY_TILES.length && !controller.signal.aborted) {
        const tile = MONTHLY_TILES[nextIndex++];
        await fetchTile(tile.x, tile.y);
      }
    };
    void Promise.all([worker(), worker()]);

    return () => {
      controller.abort();
      for (const blobUrl of createdUrls) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [monthly, taxonKey, rangeStart, rangeEnd, rangeKey]);

  const markEmpty = (tileKey: string) => {
    setEmptyTiles(prev => {
      if (prev.has(tileKey)) return prev;
      const next = new Set(prev);
      next.add(tileKey);
      return next;
    });
  };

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
            {monthly ? (
              <div className="guide-range-map-layer guide-range-map-layer-z1" role="img"
                aria-label={L(`${name} GBIF 관찰 분포 지도`, `${name} GBIF occurrence distribution map`)}>
                {MONTHLY_TILES.map(({ x, y }) => {
                  const tileKey = `${taxonKey}-${rangeKey}-${x}-${y}`;
                  const blobUrl = monthlyTileUrls[tileKey];
                  return blobUrl
                    ? <img key={tileKey} src={blobUrl} alt="" decoding="async" />
                    : <span key={tileKey} aria-hidden="true" />;
                })}
              </div>
            ) : (
              <div className="guide-range-map-layer" role="img"
                aria-label={L(`${name} GBIF 관찰 분포 지도`, `${name} GBIF occurrence distribution map`)}>
                {([0, 1] as const).map(x => {
                  const tileKey = `${taxonKey}-all-${x}`;
                  return !emptyTiles.has(tileKey)
                    ? <img key={tileKey}
                        src={gbifDensityTileUrl(taxonKey, x)} alt="" loading="lazy" decoding="async"
                        referrerPolicy="no-referrer" onError={() => markEmpty(tileKey)} />
                    : <span key={tileKey} aria-hidden="true" />;
                })}
              </div>
            )}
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
