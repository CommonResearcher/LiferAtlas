import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Bird, Check, ChevronDown, ExternalLink } from "lucide-react";
import { buildFamilyCatalog } from "../lib/species-lookup";
import { useLang } from "../lib/i18n";
import { countryName } from "../lib/region-coords";
import { loadStickerDict, stickerUrlsForCode, type StickerDict } from "./bird-stickers";
import type { SummarySpecies } from "./lifelist-summary";

const catalog = buildFamilyCatalog();

function guideColumns() {
  if (window.matchMedia("(min-width: 1320px)").matches) return 5;
  if (window.matchMedia("(min-width: 1000px)").matches) return 4;
  return window.matchMedia("(min-width: 700px)").matches ? 3 : 2;
}

function subscribeToGuideWidth(update: () => void) {
  window.addEventListener("resize", update);
  return () => window.removeEventListener("resize", update);
}

function GuideSticker({ dict, code }: { dict: StickerDict | null; code: string }) {
  const urls = dict && stickerUrlsForCode(dict, code);
  const [attempt, setAttempt] = useState(0);

  return urls && attempt < 2 ? (
    <img src={attempt === 0 ? urls.cdnUrl : urls.rawUrl} alt="" loading="lazy" decoding="async"
      referrerPolicy="no-referrer" onError={() => setAttempt(prev => prev + 1)} />
  ) : <Bird aria-hidden="true" />;
}

export default function LifeListGuide({ items, country }: {
  items: SummarySpecies[];
  country: string;
}) {
  const { L, lang, isKo } = useLang();
  const [dict, setDict] = useState<StickerDict | null>(null);
  const [regionLists, setRegionLists] = useState<Record<string, string> | null>();
  const [openFamily, setOpenFamily] = useState<number | null>(null);
  const [openSpecies, setOpenSpecies] = useState<string | null>(null);
  const [completeOnly, setCompleteOnly] = useState(false);
  const activeCard = useRef<HTMLElement>(null);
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
  const seen = useMemo(() => new Map(items.flatMap(item => item.code ? [[item.code, item] as const] : [])), [items]);
  const region = country ? regionLists?.[country] : undefined;
  const regionFamilies = useMemo(() => {
    if (country && region === undefined) return [];
    const regionalCodes = country ? new Set([...(region ?? "").split(" "), ...seen.keys()]) : null;

    return catalog.flatMap(family => {
      const species = regionalCodes ? family.species.filter(bird => regionalCodes.has(bird.code)) : family.species;
      return species.length ? [{ ...family, species, count: species.filter(bird => seen.has(bird.code)).length }] : [];
    });
  }, [country, region, seen]);

  const totals = regionFamilies.reduce((summary, family) => ({
    seen: summary.seen + family.count,
    species: summary.species + family.species.length,
    completed: summary.completed + Number(family.count === family.species.length),
  }), { seen: 0, species: 0, completed: 0 });
  const percent = new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 1 });
  const sections = [
    {
      key: "seen",
      families: regionFamilies.filter(family => family.count > 0 &&
        (!completeOnly || family.count === family.species.length)),
    },
    {
      key: "unseen",
      heading: L("아직 관찰하지 않은 과", "Families not yet seen"),
      families: completeOnly ? [] : regionFamilies.filter(family => family.count === 0),
    },
  ].filter(section => section.families.length > 0);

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
    activeCard.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [openFamily, columns]);

  return (
    <section className="guide-panel" aria-label={L("도감", "Field guide")}>
      <header className="guide-title">
        <h2>{country
          ? L(`${countryName(country, lang)} 도감`, `${countryName(country, lang)} field guide`)
          : L("전 세계 도감", "Worldwide field guide")}</h2>
        {regionFamilies.length > 0 && <div className="guide-totals" aria-live="polite">
          <span>{L("관찰", "Seen")} <strong>{totals.seen} / {totals.species}{isKo ? "종" : ""} ({percent.format(totals.seen / totals.species)})</strong></span>
          <button type="button" className="guide-complete-filter" aria-pressed={completeOnly}
            onClick={() => {
              setCompleteOnly(only => !only);
              setOpenFamily(null);
              setOpenSpecies(null);
            }}>
            {L("완성", "Complete")} <strong>{totals.completed} / {regionFamilies.length}{isKo ? "과" : " families"}</strong>
          </button>
        </div>}
      </header>
      {country && regionLists === undefined
        ? <p>{L("지역 도감 준비 중…", "Loading regional field guide…")}</p>
        : country && region === undefined
          ? <p>{L("이 지역의 종 목록을 불러올 수 없습니다.", "The species checklist for this region is unavailable.")}</p>
          : !sections.length && <p>{completeOnly
            ? L("완성한 과가 없습니다.", "No completed families.")
            : L("표시할 과가 없습니다.", "No families to show.")}</p>}
      {sections.map(({ key, heading, families }) => {
        const orderedFamilies = [...families];
        const openIndex = orderedFamilies.findIndex(family => family.index === openFamily);
        if (openIndex >= 0) {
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
                const open = openFamily === family.index;
                const title = (isKo && family.korean) || family.english;
                const total = family.species.length;
                const { count } = family;
                const complete = count === total;
                const stickerSpecies = dict
                  ? family.species.filter(species => Object.hasOwn(dict.byCode, species.code))
                  : [];
                // Spread the previews across the family instead of using adjacent species.
                const coverLimit = Math.min(7, 3 + Math.max(0, Math.ceil(Math.log2(total / 6))));
                const coverCount = Math.min(coverLimit, stickerSpecies.length);
                const covers = coverCount < 2 ? stickerSpecies.slice(0, coverCount) : Array.from(
                  { length: coverCount },
                  (_, i) => stickerSpecies[Math.round(i * (stickerSpecies.length - 1) / (coverCount - 1))],
                );
                const detailId = "guide-family-" + family.index;
                const details = open ? [...family.species] : [];
                const activeIndex = details.findIndex(species => species.code === openSpecies && seen.has(species.code));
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
                        {covers.length ? covers.map(species => (
                          <span key={species.code} className="guide-cover-sticker">
                            <GuideSticker dict={dict} code={species.code} />
                          </span>
                        )) : <Bird />}
                      </span>}
                      <span className="guide-family-heading">
                        <strong>{title}</strong>
                        <ChevronDown aria-hidden="true" />
                      </span>
                      <span className="guide-family-progress">
                        <span>{count} / {total}{isKo ? "종" : ""}</span>
                        <progress aria-label={L(`${title} 관찰한 종`, `${title} species seen`)} value={count} max={total} />
                        {complete && <Check size={15} role="img" aria-label={L("완료", "Complete")} />}
                      </span>
                    </button>
                    {open && <ul id={detailId} className="guide-species-grid" aria-label={title} tabIndex={0}>
                      {details.map(species => {
                        const record = seen.get(species.code);
                        const expanded = Boolean(record) && openSpecies === species.code;
                        const name = (isKo && species.korean) || species.english;
                        const recordId = "guide-record-" + species.code;
                        const sticker = <GuideSticker dict={dict} code={species.code} />;
                        const place = record?.loc || record?.countryLabel;
                        const locationUrl = record?.locId && /^L[0-9]+$/i.test(record.locId)
                          ? "https://ebird.org/hotspot/" + record.locId : undefined;
                        const firstChecklist = checklistUrl(record?.subId);
                        const names = <>
                          <strong>{name}</strong>
                          {(name !== species.english || species.scientific) && <span className="guide-species-taxonomy">
                            {name !== species.english && <span lang="en">{species.english}</span>}
                            {species.scientific && <i>{species.scientific}</i>}
                          </span>}
                        </>;
                        return (
                          <li key={species.code} className="guide-species" data-seen={Boolean(record)} data-expanded={expanded}>
                            <div className="guide-species-card">
                              {record
                                ? <button type="button" className="guide-species-art guide-species-button"
                                  aria-label={L(`${name} 관찰 기록`, `${name} observation details`)}
                                  aria-expanded={expanded} aria-controls={expanded ? recordId : undefined}
                                  onClick={() => setOpenSpecies(expanded ? null : species.code)}>
                                  {sticker}
                                </button>
                                : <div className="guide-species-art" aria-hidden="true">{sticker}</div>}
                              {!expanded && names}
                            </div>
                            {expanded && record && <div id={recordId} className="guide-observation">
                              <div className="guide-observation-name">{names}</div>
                              <dl>
                                <div>
                                  <dt>{L("처음 본 날짜", "First seen")} :</dt>
                                  <dd>{firstChecklist
                                    ? <a href={firstChecklist} target="_blank" rel="noopener noreferrer">{displayDate(record.date)}</a>
                                    : displayDate(record.date)}</dd>
                                </div>
                                <div className="guide-observation-location">
                                  <dt>{L("관찰 장소", "Location")} :</dt>
                                  <dd title={place}>{place && locationUrl
                                    ? <a href={locationUrl} target="_blank" rel="noopener noreferrer">{place}</a>
                                    : place || L("기록 없음", "Unavailable")}</dd>
                                </div>
                              </dl>
                              <a className="guide-observation-link" href={`https://ebird.org/species/${encodeURIComponent(species.code)}`}
                                target="_blank" rel="noopener noreferrer">
                                {L("eBird 종 페이지", "eBird species page")} <ExternalLink size={13} aria-hidden="true" />
                              </a>
                            </div>}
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
