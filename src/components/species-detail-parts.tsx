import { useEffect, useMemo, useState } from "react";
import { Bird } from "lucide-react";
import ebirdLogo from "../assets/brands/ebird.svg";
import birdsOfTheWorldLogo from "../assets/brands/birds-of-the-world.svg";
import merlinLogo from "../assets/brands/merlin.svg";
import {
  classifyRarity,
  gbifBasemapTileUrl,
  gbifDensityTileUrl,
  gbifMonthlyTileUrl,
  gbifVerbatimMonthlyTileUrl,
  gbifVerbatimTileUrl,
  isGbifMonthFiltered,
  isMonthInRange,
  loadGbifIucnCategory,
  loadGbifMonthlyCounts,
  loadGbifTaxonKey,
  lookupCountryFrequencyCount,
  peekGbifIucnCategory,
  peekGbifMonthlyCounts,
  type CountryFrequencyData,
  type GbifMonthRange,
  type IucnCode,
  type RarityTier,
} from "../lib/gbif-range";
import { loadStaticIucnCategory, peekStaticIucnCategory } from "bird-taxonomy/iucn";
import { useLang } from "../lib/i18n";
import { countryName } from "bird-taxonomy/regions";
import { loadBirdPhoto } from "./bird-board";
import { loadStickerDict, stickerUrlsForCode, type StickerDict } from "./bird-stickers";
import { getCachedSizeDict, loadSizeDict, type SizeDict } from "../lib/species-sizes";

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

export function hotspotUrl(locId?: string) {
  return locId && /^L[0-9]+$/i.test(locId) ? "https://ebird.org/hotspot/" + locId : undefined;
}

export function formatObservationDate(value: string | undefined, lang: string, fallback: string) {
  if (!value) return fallback;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeZone: "UTC" }).format(parsed)
    : value;
}

export function resolveObservedMonths(record?: {
  date?: string;
  observedMonths?: number[];
}): number[] | undefined {
  if (!record) return undefined;
  if (record.observedMonths && record.observedMonths.length > 0) return record.observedMonths;
  const match = record.date?.match(/^\d{4}-(\d{2})-/);
  if (!match) return undefined;
  const month = Number(match[1]);
  return month >= 1 && month <= 12 ? [month] : undefined;
}

export function GuideObservationDates({
  record,
}: {
  record: {
    date?: string;
    loc?: string;
    countryLabel?: string;
    locId?: string;
    subId?: string;
    latestDate?: string;
    latestLoc?: string;
    latestLocId?: string;
    latestSubId?: string;
  };
}) {
  const { L, lang } = useLang();
  const fallback = L("기록 없음", "Unavailable");
  const firstChecklist = checklistUrl(record.subId);
  const firstPlace = record.loc || record.countryLabel;
  const firstHotspot = hotspotUrl(record.locId);

  const hasDistinctLatest = Boolean(
    record.latestDate && (
      record.latestDate !== record.date
      || (record.latestSubId && record.subId && record.latestSubId !== record.subId)
      || (record.latestLoc && record.loc && record.latestLoc !== record.loc)
    ),
  );
  const latestChecklist = checklistUrl(record.latestSubId);
  const latestPlace = record.latestLoc || record.countryLabel;
  const latestHotspot = hotspotUrl(record.latestLocId);

  const renderDatePlace = (
    date: string | undefined,
    checklistHref: string | undefined,
    place: string | undefined,
    hotspotHref: string | undefined,
  ) => (
    <>
      {checklistHref ? (
        <a
          className="guide-observation-link guide-observation-date-val"
          href={checklistHref}
          target="_blank"
          rel="noopener noreferrer"
        >
          {formatObservationDate(date, lang, fallback)}
        </a>
      ) : (
        <span className="guide-observation-date-val">{formatObservationDate(date, lang, fallback)}</span>
      )}
      {place && (
        <span className="guide-observation-place-wrap">
          <span aria-hidden="true">(</span>
          {hotspotHref ? (
            <a
              className="guide-observation-link guide-observation-place"
              href={hotspotHref}
              target="_blank"
              rel="noopener noreferrer"
              title={place}
            >
              {place}
            </a>
          ) : (
            <span className="guide-observation-place" title={place}>{place}</span>
          )}
          <span aria-hidden="true">)</span>
        </span>
      )}
    </>
  );

  return (
    <dl className="guide-observation-dates">
      <div className="guide-observation-date-row">
        <dt>{L("첫 관찰 일자 :", "First observed:")}</dt>
        <dd>{renderDatePlace(record.date, firstChecklist, firstPlace, firstHotspot)}</dd>
      </div>
      {hasDistinctLatest && (
        <div className="guide-observation-date-row">
          <dt>{L("최근 관찰 일자 :", "Last observed:")}</dt>
          <dd>{renderDatePlace(record.latestDate, latestChecklist, latestPlace, latestHotspot)}</dd>
        </div>
      )}
    </dl>
  );
}

export function ExtinctBirdIcon() {
  return (
    <svg
      className="guide-extinct-icon"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M11 2.5h2v5h5v2.2h-5l-.45 11.8h-1.1L11 9.7H6V7.5h5v-5Z" />
    </svg>
  );
}

export function SpeciesStickerArt({
  dict,
  code,
  extinct = false,
}: {
  dict: StickerDict | null;
  code?: string;
  extinct?: boolean;
}) {
  const urls = dict && code ? stickerUrlsForCode(dict, code) : null;
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setAttempt(0);
  }, [code]);

  if (urls && attempt < 2) {
    return (
      <img src={attempt === 0 ? urls.cdnUrl : urls.rawUrl} alt="" loading="lazy" decoding="async"
        referrerPolicy="no-referrer" onError={() => setAttempt(prev => prev + 1)} />
    );
  }

  if (extinct) {
    return <ExtinctBirdIcon />;
  }

  return <Bird aria-hidden="true" />;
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
    import("bird-taxonomy/data/species-traits.json").then(({ default: data }) => {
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

const SIZE_ANCHORS = [
  { code: "eutspa", size: 12.6, ko: "참새", en: "Sparrow", height: 22 },
  { code: "palthr1", size: 20, ko: "지빠귀", en: "Thrush", height: 27 },
  { code: "rocpig", size: 32, ko: "비둘기", en: "Pigeon", height: 32 },
  { code: "carcro1", size: 42, ko: "까마귀", en: "Crow", height: 37 },
  { code: "graher1", size: 59, ko: "왜가리", en: "Heron", height: 43 },
  { code: "whoswa", size: 92, ko: "큰고니", en: "Swan", height: 48 },
] as const;

function SizeAnchorSticker({ dict, code }: { dict: StickerDict | null; code: string }) {
  const urls = dict ? stickerUrlsForCode(dict, code) : null;
  const [attempt, setAttempt] = useState(0);
  if (urls && attempt < 2) {
    return (
      <img
        src={attempt === 0 ? urls.cdnUrl : urls.rawUrl}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setAttempt(prev => prev + 1)}
      />
    );
  }
  return <Bird aria-hidden="true" />;
}

export function GuideSizeScale({
  code,
  dict,
}: {
  code?: string;
  dict?: StickerDict | null;
}) {
  const { L, isKo } = useLang();
  const [sizes, setSizes] = useState<SizeDict | null>(() => getCachedSizeDict());
  const [fallbackDict, setFallbackDict] = useState<StickerDict | null>(null);
  const activeDict = dict ?? fallbackDict;

  useEffect(() => {
    if (sizes) return;
    let active = true;
    void loadSizeDict().then(result => {
      if (active && result) setSizes(result);
    });
    return () => { active = false; };
  }, [sizes]);

  useEffect(() => {
    if (dict !== undefined) return;
    let active = true;
    void loadStickerDict().then(result => {
      if (active) setFallbackDict(result);
    });
    return () => { active = false; };
  }, [dict]);

  const key = code?.toLowerCase();
  const value = key && sizes && Object.hasOwn(sizes, key) ? sizes[key] : undefined;
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null;

  const first = SIZE_ANCHORS[0];
  const last = SIZE_ANCHORS[SIZE_ANCHORS.length - 1];
  let pos = 0;
  let activeIndices: number[] = [0];
  let summary = "";

  if (value <= first.size) {
    pos = value < first.size * 0.78 ? 0 : 0;
    activeIndices = [0];
    summary = value < first.size * 0.78
      ? L("참새보다 작음", "Smaller than a sparrow")
      : L("참새 크기", "Sparrow-sized");
  } else if (value >= last.size) {
    pos = SIZE_ANCHORS.length - 1;
    activeIndices = [SIZE_ANCHORS.length - 1];
    summary = value > last.size * 1.25
      ? L("큰고니보다 큼", "Larger than a swan")
      : L("큰고니 크기", "Swan-sized");
  } else {
    for (let i = 0; i < SIZE_ANCHORS.length - 1; i++) {
      const a = SIZE_ANCHORS[i];
      const b = SIZE_ANCHORS[i + 1];
      if (value >= a.size && value <= b.size) {
        const t = (Math.log(value) - Math.log(a.size)) / (Math.log(b.size) - Math.log(a.size));
        pos = i + t;
        if (t < 0.32) {
          activeIndices = [i];
          summary = isKo ? `${a.ko} 크기` : `${a.en}-sized`;
        } else if (t > 0.68) {
          activeIndices = [i + 1];
          summary = isKo ? `${b.ko} 크기` : `${b.en}-sized`;
        } else {
          activeIndices = [i, i + 1];
          summary = isKo ? `${a.ko}~${b.ko} 크기` : `${a.en} to ${b.en}`;
        }
        break;
      }
    }
  }

  const activeSet = new Set(activeIndices);
  // Center of first col is 1/12 (8.333%), center of last col is 11/12 (91.667%)
  const markerPercent = ((pos + 0.5) / SIZE_ANCHORS.length) * 100;

  return (
    <div
      className="guide-size-scale"
      role="group"
      aria-label={L(`크기 비교: ${summary}`, `Size comparison: ${summary}`)}
    >
      <div className="guide-size-grid">
        {SIZE_ANCHORS.map((anchor, idx) => {
          const active = activeSet.has(idx);
          const label = isKo ? anchor.ko : anchor.en;
          return (
            <div
              key={anchor.code}
              className="guide-size-step"
              data-active={active || undefined}
              title={label}
            >
              <span
                className="guide-size-art"
                style={{ height: `${anchor.height}px` }}
                aria-hidden="true"
              >
                <SizeAnchorSticker dict={activeDict} code={anchor.code} />
              </span>
            </div>
          );
        })}
      </div>
      <div className="guide-size-track" aria-hidden="true">
        <span className="guide-size-fill" style={{ width: `${markerPercent}%` }} />
        <span className="guide-size-marker" style={{ left: `${markerPercent}%` }} />
      </div>
    </div>
  );
}

const failedMacaulayIds = new Set<string>();

function macaulayPhotoUrls(id: string) {
  return {
    src: `https://cdn.download.ams.birds.cornell.edu/api/v1/asset/${id}/900`,
    original: `https://cdn.download.ams.birds.cornell.edu/api/v1/asset/${id}/1200`,
  };
}

export function GuidePhoto({ name, english, scientific, mediaIds, expandPhoto }: {
  name: string;
  english: string;
  scientific?: string;
  mediaIds?: string[];
  expandPhoto: ExpandPhoto;
}) {
  const { L } = useLang();
  const mediaKey = useMemo(
    () => (mediaIds ?? []).filter(id => /^[1-9]\d*$/.test(id)).join(","),
    [mediaIds],
  );
  const candidates = useMemo(
    () => (mediaKey ? mediaKey.split(",").filter(id => !failedMacaulayIds.has(id)) : []),
    [mediaKey],
  );
  const [mlIndex, setMlIndex] = useState(0);
  const [loadedMlId, setLoadedMlId] = useState<string | null>(null);
  const [wikiPhoto, setWikiPhoto] = useState<Awaited<ReturnType<typeof loadBirdPhoto>>>();

  useEffect(() => {
    setMlIndex(0);
    setLoadedMlId(null);
    setWikiPhoto(undefined);
  }, [name, english, scientific, mediaKey]);

  const activeMlId = mlIndex < candidates.length ? candidates[mlIndex] : undefined;

  useEffect(() => {
    if (activeMlId) return;
    let active = true;
    setWikiPhoto(undefined);
    void loadBirdPhoto({ name, english, scientific }).then(result => {
      if (active) setWikiPhoto(result);
    });
    return () => { active = false; };
  }, [activeMlId, name, english, scientific]);

  const activeMlPhoto = activeMlId ? macaulayPhotoUrls(activeMlId) : null;
  const shownPhoto = activeMlPhoto ?? wikiPhoto ?? null;
  const isChecklistPhoto = Boolean(activeMlPhoto);
  const showSourceBadge = isChecklistPhoto ? loadedMlId === activeMlId : Boolean(wikiPhoto);

  return (
    <figure className="guide-reference-photo">
      {shownPhoto ? (
        <>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={L(`${name} 사진 확대`, `Enlarge ${name} photo`)}
            onClick={() => expandPhoto({ name, src: shownPhoto.src, original: shownPhoto.original })}
          >
            <img
              key={shownPhoto.src}
              src={shownPhoto.src}
              alt=""
              decoding="async"
              referrerPolicy="no-referrer"
              onLoad={() => {
                if (activeMlId) setLoadedMlId(activeMlId);
              }}
              onError={() => {
                if (activeMlId) {
                  failedMacaulayIds.add(activeMlId);
                  setMlIndex(i => i + 1);
                } else {
                  setWikiPhoto(null);
                }
              }}
            />
          </button>
          {showSourceBadge && (
            <figcaption className="guide-photo-source" data-source={isChecklistPhoto ? "checklist" : "wiki"}>
              {isChecklistPhoto ? L("내 사진", "My photo") : L("위키백과", "Wikipedia")}
            </figcaption>
          )}
        </>
      ) : (
        <span role="status">
          {wikiPhoto === undefined && !activeMlId
            ? L("사진 불러오는 중…", "Loading photo…")
            : L("사진 없음", "Photo unavailable")}
        </span>
      )}
    </figure>
  );
}

export function EbirdIcon() {
  return <img src={ebirdLogo} alt="" aria-hidden="true" decoding="async" />;
}

export function MerlinIcon() {
  return <img src={merlinLogo} alt="" aria-hidden="true" decoding="async" />;
}

export function BirdsOfTheWorldIcon() {
  return <img src={birdsOfTheWorldLogo} alt="" aria-hidden="true" decoding="async" />;
}

export function SpeciesBrandLinks({ code, mobileApp }: { code?: string; mobileApp: boolean }) {
  const { L } = useLang();
  if (!code || !/^[a-z0-9]+$/i.test(code)) return null;

  return (
    <div className="guide-species-brand-links">
      {mobileApp && (
        <a
          className="guide-species-brand-link"
          data-brand="merlin"
          href={`https://merlinbirds.org/species/${code}`}
          rel="noopener noreferrer"
          aria-label={L("멀린 종 페이지", "Merlin species page")}
          title={L("멀린 종 페이지", "Merlin species page")}
        >
          <MerlinIcon />
        </a>
      )}
      <a
        className="guide-species-brand-link"
        data-brand="ebird"
        href={`https://ebird.org/species/${code}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={L("eBird 종 페이지", "eBird species page")}
        title={L("eBird 종 페이지", "eBird species page")}
      >
        <EbirdIcon />
      </a>
      <a
        className="guide-species-brand-link"
        data-brand="bow"
        href={`https://birdsoftheworld.org/bow/species/${code}/cur/introduction`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={L("Birds of the World 종 페이지", "Birds of the World species page")}
        title={L("Birds of the World 종 페이지", "Birds of the World species page")}
      >
        <BirdsOfTheWorldIcon />
      </a>
    </div>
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

const WORLD_TILES_Z0: readonly { x: 0 | 1; y: 0 }[] = [
  { x: 0, y: 0 }, { x: 1, y: 0 },
];

export function GuideRangeMap({ name, scientific, scientificAliases, monthRange }: {
  name: string;
  scientific?: string;
  scientificAliases?: string[];
  monthRange?: GbifMonthRange | null;
}) {
  const { L } = useLang();
  const [taxonKey, setTaxonKey] = useState<number | null>();
  const [emptyTiles, setEmptyTiles] = useState<Set<string>>(() => new Set());
  const [adhocTileUrls, setAdhocTileUrls] = useState<Record<string, string>>({});
  const [basemapFailed, setBasemapFailed] = useState(false);

  const cleanScientific = scientific?.trim() ?? "";
  const aliasesKey = scientificAliases?.join("|") ?? "";
  const monthly = Boolean(monthRange && isGbifMonthFiltered(monthRange));
  const rangeStart = monthly && monthRange ? monthRange.start : 0;
  const rangeEnd = monthly && monthRange ? monthRange.end : 0;
  const rangeKey = monthly ? `${rangeStart}-${rangeEnd}` : "all";
  const useVerbatim = taxonKey === null && Boolean(cleanScientific);
  const useAdhocFetch = (typeof taxonKey === "number" && monthly) || useVerbatim;

  useEffect(() => {
    let active = true;
    setTaxonKey(undefined);
    setEmptyTiles(new Set());
    setBasemapFailed(false);
    void loadGbifTaxonKey(cleanScientific || undefined, scientificAliases).then(key => {
      if (active) setTaxonKey(key);
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanScientific, aliasesKey]);

  useEffect(() => {
    setEmptyTiles(new Set());
  }, [taxonKey, rangeKey]);

  useEffect(() => {
    if (!useAdhocFetch) {
      setAdhocTileUrls({});
      return;
    }
    const controller = new AbortController();
    const createdUrls: string[] = [];
    const activeRange: GbifMonthRange = { start: rangeStart, end: rangeEnd };
    const sourceKey = typeof taxonKey === "number" ? String(taxonKey) : `v:${cleanScientific}`;
    const tiles: readonly { x: number; y: number }[] = monthly ? MONTHLY_TILES : WORLD_TILES_Z0;
    setAdhocTileUrls({});

    const fetchTile = async (x: number, y: number) => {
      const tileKey = `${sourceKey}-${rangeKey}-${x}-${y}`;
      const url = typeof taxonKey === "number"
        ? gbifMonthlyTileUrl(taxonKey, x as 0 | 1 | 2 | 3, y as 0 | 1, activeRange)
        : monthly
          ? gbifVerbatimMonthlyTileUrl(cleanScientific, x as 0 | 1 | 2 | 3, y as 0 | 1, activeRange)
          : gbifVerbatimTileUrl(cleanScientific, x as 0 | 1);
      for (let attempt = 0; attempt < 2; attempt++) {
        if (controller.signal.aborted) return;
        try {
          const res = await fetch(url, { signal: controller.signal });
          if (res.status === 200) {
            const blob = await res.blob();
            if (controller.signal.aborted) return;
            const blobUrl = URL.createObjectURL(blob);
            createdUrls.push(blobUrl);
            setAdhocTileUrls(prev => ({ ...prev, [tileKey]: blobUrl }));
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
      while (nextIndex < tiles.length && !controller.signal.aborted) {
        const tile = tiles[nextIndex++];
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
  }, [useAdhocFetch, monthly, taxonKey, cleanScientific, rangeStart, rangeEnd, rangeKey]);

  const markEmpty = (tileKey: string) => {
    setEmptyTiles(prev => {
      if (prev.has(tileKey)) return prev;
      const next = new Set(prev);
      next.add(tileKey);
      return next;
    });
  };

  const sourceKey = typeof taxonKey === "number" ? String(taxonKey) : `v:${cleanScientific}`;
  const canRenderMap = (typeof taxonKey === "number" || useVerbatim) && !basemapFailed;

  return (
    <figure className="guide-range-map">
      <div className="guide-range-map-frame">
        {canRenderMap ? (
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
                  const tileKey = `${sourceKey}-${rangeKey}-${x}-${y}`;
                  const blobUrl = adhocTileUrls[tileKey];
                  return blobUrl
                    ? <img key={tileKey} src={blobUrl} alt="" decoding="async" />
                    : <span key={tileKey} aria-hidden="true" />;
                })}
              </div>
            ) : typeof taxonKey === "number" ? (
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
            ) : (
              <div className="guide-range-map-layer" role="img"
                aria-label={L(`${name} GBIF 관찰 분포 지도`, `${name} GBIF occurrence distribution map`)}>
                {WORLD_TILES_Z0.map(({ x, y }) => {
                  const tileKey = `${sourceKey}-${rangeKey}-${x}-${y}`;
                  const blobUrl = adhocTileUrls[tileKey];
                  return blobUrl
                    ? <img key={tileKey} src={blobUrl} alt="" decoding="async" />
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

const IUCN_LABELS: Record<IucnCode, [string, string]> = {
  LC: ["관심대상", "Least Concern"],
  NT: ["준위협", "Near Threatened"],
  VU: ["취약", "Vulnerable"],
  EN: ["위기", "Endangered"],
  CR: ["위급", "Critically Endangered"],
  EW: ["야생절멸", "Extinct in the Wild"],
  EX: ["절멸", "Extinct"],
  DD: ["정보부족", "Data Deficient"],
};

const RARITY_LABELS: Record<RarityTier, [string, string]> = {
  common: ["흔함", "Common"],
  uncommon: ["드묾", "Uncommon"],
  rare: ["희귀", "Rare"],
  "very-rare": ["매우 희귀", "Very Rare"],
};

const MONTH_SHORT_EN_CHART = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function SpeciesRarityTag({ tier }: { tier?: RarityTier | null }) {
  const { L } = useLang();
  if (!tier) return null;
  return (
    <span className="guide-rarity-tag" data-rarity={tier}>
      {L(...RARITY_LABELS[tier])}
    </span>
  );
}

export function GuideSpeciesStatusRow({
  code,
  scientific,
  scientificAliases,
  country,
  countryFreq,
  countryFreqLoading,
  monthRange,
  familyContext,
}: {
  code?: string;
  scientific?: string;
  scientificAliases?: string[];
  country?: string;
  countryFreq?: CountryFrequencyData | null;
  countryFreqLoading?: boolean;
  monthRange?: GbifMonthRange | null;
  familyContext?: string;
}) {
  const { L } = useLang();
  const aliasesKey = scientificAliases?.join("|") ?? "";
  const [iucn, setIucn] = useState<IucnCode | null | undefined>(() => {
    const staticHit = peekStaticIucnCategory(code);
    if (staticHit) return staticHit;
    if (!code || staticHit === null) return peekGbifIucnCategory(scientific);
    return undefined;
  });
  const validCountry = country && country !== "XX" && /^[A-Z]{2}$/i.test(country.trim())
    ? country.trim().toUpperCase()
    : "";
  const directCount = validCountry && countryFreq
    ? lookupCountryFrequencyCount(countryFreq, scientific, scientificAliases)
    : undefined;
  const filtered = Boolean(monthRange && isGbifMonthFiltered(monthRange));
  const rangeStart = filtered && monthRange ? monthRange.start : 0;
  const rangeEnd = filtered && monthRange ? monthRange.end : 0;

  const computeFallback = (months: number[] | null | undefined) => {
    if (months === undefined) return undefined;
    if (!months) return null;
    const range = filtered ? { start: rangeStart, end: rangeEnd } : null;
    return months.reduce((acc, c, idx) => acc + (isMonthInRange(idx + 1, range) ? c : 0), 0);
  };

  const [fallbackCount, setFallbackCount] = useState<number | null | undefined>(() => (
    validCountry && countryFreq && directCount === undefined && scientific
      ? computeFallback(peekGbifMonthlyCounts(scientific, validCountry))
      : null
  ));

  useEffect(() => {
    let active = true;
    const resolveIucn = async () => {
      if (code) {
        const peeked = peekStaticIucnCategory(code);
        if (peeked) {
          if (active) setIucn(peeked);
          return;
        }
        if (peeked === undefined) {
          if (active) setIucn(undefined);
          const loaded = await loadStaticIucnCategory(code);
          if (!active) return;
          if (loaded) {
            setIucn(loaded);
            return;
          }
        }
      }
      const cached = peekGbifIucnCategory(scientific);
      if (active) setIucn(cached);
      if (cached !== undefined) return;
      const fallbackCode = await loadGbifIucnCategory(scientific, scientificAliases);
      if (active) setIucn(fallbackCode);
    };
    void resolveIucn();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, scientific, aliasesKey]);

  useEffect(() => {
    if (!validCountry || !countryFreq || directCount !== undefined || !scientific) {
      setFallbackCount(null);
      return;
    }
    const cached = peekGbifMonthlyCounts(scientific, validCountry);
    if (cached !== undefined) {
      setFallbackCount(computeFallback(cached));
      return;
    }
    let active = true;
    setFallbackCount(undefined);
    void loadGbifMonthlyCounts(scientific, validCountry, scientificAliases).then(months => {
      if (!active) return;
      setFallbackCount(computeFallback(months));
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validCountry, countryFreq, directCount, scientific, filtered, rangeStart, rangeEnd]);

  const resolvedCount = directCount !== undefined ? directCount : (fallbackCount ?? null);
  const rarityTier = validCountry && countryFreq && countryFreq.maxCount > 0 && resolvedCount !== null
    ? classifyRarity(resolvedCount, countryFreq.maxCount)
    : null;
  const iucnLoading = Boolean(code || scientific) && iucn === undefined;
  const rarityLoading = Boolean(validCountry) && (
    Boolean(countryFreqLoading)
    || (Boolean(countryFreq) && directCount === undefined && fallbackCount === undefined)
  );
  const showLoading = iucnLoading || rarityLoading;

  if (!familyContext && !iucn && !rarityTier && !showLoading) return null;

  return (
    <div className="guide-species-status-row">
      {familyContext && <span className="guide-split-species-family">{familyContext}</span>}
      {iucn && (
        <span
          className="guide-iucn-badge"
          data-iucn={iucn}
          title={`IUCN ${L(...IUCN_LABELS[iucn])} (${iucn})`}
          aria-label={`IUCN ${L(...IUCN_LABELS[iucn])} (${iucn})`}
        >
          {iucn}
        </span>
      )}
      <SpeciesRarityTag tier={rarityTier} />
      {showLoading && (
        <span className="guide-status-loading" role="status">
          {L("로딩 중…", "Loading…")}
        </span>
      )}
    </div>
  );
}

export function GuideSeasonBarChart({
  scientific,
  scientificAliases,
  country,
  monthRange,
  observedMonths,
}: {
  scientific?: string;
  scientificAliases?: string[];
  country?: string;
  monthRange?: GbifMonthRange | null;
  observedMonths?: number[];
}) {
  const { L, lang, isKo } = useLang();
  const validCountry = country && country !== "XX" && /^[A-Z]{2}$/i.test(country.trim())
    ? country.trim().toUpperCase()
    : "";
  const [months, setMonths] = useState<number[] | null | undefined>(
    () => peekGbifMonthlyCounts(scientific, validCountry),
  );
  const filtered = Boolean(monthRange && isGbifMonthFiltered(monthRange));
  const rangeStart = filtered && monthRange ? monthRange.start : 0;
  const rangeEnd = filtered && monthRange ? monthRange.end : 0;
  const activeRange = filtered ? { start: rangeStart, end: rangeEnd } : null;
  const observedSet = new Set(observedMonths ?? []);
  const hasObserved = observedSet.size > 0;

  useEffect(() => {
    const cached = peekGbifMonthlyCounts(scientific, validCountry);
    setMonths(cached);
    if (cached !== undefined) return;
    let active = true;
    void loadGbifMonthlyCounts(scientific, validCountry, scientificAliases).then(result => {
      if (active) setMonths(result);
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scientific, validCountry]);

  const regionLabel = validCountry ? countryName(validCountry, lang) : L("전 세계", "World");
  const total = months ? months.reduce((acc, c) => acc + c, 0) : 0;
  const max = months ? Math.max(...months, 0) : 0;

  return (
    <div
      className="guide-season-chart"
      data-loading={months === undefined || undefined}
      role="group"
      aria-label={L(`${regionLabel} 출현 빈도`, `${regionLabel} seasonal frequency`)}
    >
      <div className="guide-season-header">
        <strong>{regionLabel}</strong>
        <span className="guide-season-subtitle">{L("출현 빈도", "Seasonal frequency")}</span>
        <span className="guide-season-meta">
          {hasObserved && (
            <span className="guide-season-observed-legend">
              <span className="guide-season-observed-dot" aria-hidden="true" />
              {L("내 관찰", "Observed")}
            </span>
          )}
          {months === undefined ? (
            <span className="guide-season-status" role="status">{L("로딩 중…", "Loading…")}</span>
          ) : (!months || total === 0) ? (
            <span className="guide-season-status" role="status">{L("기록 없음", "No records")}</span>
          ) : null}
        </span>
      </div>
      <div className="guide-season-bars">
        {Array.from({ length: 12 }, (_, idx) => {
          const monthNum = idx + 1;
          const count = months?.[idx] ?? 0;
          const inRange = isMonthInRange(monthNum, activeRange);
          const userObserved = observedSet.has(monthNum);
          const heightStyle = count > 0 && max > 0
            ? { height: `max(2px, ${Math.round((count / max) * 100)}%)` }
            : { height: "0px" };
          const monthLabel = isKo ? `${monthNum}월` : MONTH_SHORT_EN_CHART[idx];
          const baseTip = months
            ? `${monthLabel}: ${count.toLocaleString(lang)}${isKo ? "건" : " records"}`
            : monthLabel;
          const tip = userObserved
            ? `${baseTip} · ${L("내 관찰", "Observed")}`
            : baseTip;
          return (
            <div
              key={monthNum}
              className="guide-season-col"
              data-observed={userObserved || undefined}
              title={tip}
            >
              <span className="guide-season-track" aria-hidden="true">
                <span
                  className="guide-season-bar"
                  data-active={filtered ? (inRange ? "true" : "false") : "true"}
                  style={heightStyle}
                />
              </span>
              {hasObserved && (
                <span
                  className="guide-season-observed-mark"
                  data-observed={userObserved ? "true" : "false"}
                  aria-hidden="true"
                />
              )}
              <span className="guide-season-month">{isKo ? `${monthNum}월` : MONTH_SHORT_EN_CHART[idx]}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
