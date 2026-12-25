import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Bird,
  CalendarDays,
  ExternalLink,
  FileImage,
  LayoutGrid,
  List,
  Map as MapIcon,
  Trash2,
  Upload,
} from "lucide-react";
import { BirdPhotoBoard, BirdThumb, type BoardSpecies } from "./bird-board";
import { BirdStickerPoster, BirdStickerThumb, type StickerSpecies } from "./bird-stickers";
import { LifeListTimeline } from "./lifelist-timeline";
import { speciesKey, type LifeListEntry, type StoredLifeList } from "../lib/life-list";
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

type SummaryTab = "list" | "stickers" | "board" | "map" | "timeline";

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
        (e.target as Element).setPointerCapture(e.pointerId);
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
        suppress.current = Math.max(dx, dy) > 8;
        if (dx > dy && dx >= Math.min(24, e.currentTarget.clientWidth * 0.24)) setPhoto(e.clientX < origin.x);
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
  const [tab, setTab] = useState<SummaryTab>("list");
  const [dictionary, setDictionary] = useState<typeof import("../lib/species-lookup")>();
  const [mobileApp, setMobileApp] = useState(false);
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState("");
  const [year, setYear] = useState("");
  const [image, expand] = useState<{ name: string; src: string; original?: string; sticker?: boolean }>();
  const preview = useRef<HTMLDialogElement>(null);
  const csvPicker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMobileApp(
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1),
    );
    import("../lib/species-lookup").then(setDictionary).catch(() => {});
  }, []);

  useEffect(() => {
    setCountry("");
    setYear("");
    setQuery("");
  }, [lifeList.updatedAt, lifeList.sourceName]);

  useLayoutEffect(() => {
    if (image) preview.current?.showModal();
  }, [image]);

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

  const activeSpecies = useMemo(
    () => (country ? (countrySpeciesMap.get(country) ?? []) : worldSpecies),
    [country, countrySpeciesMap, worldSpecies],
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

  const familyGroups = useMemo(() => {
    type Group = { key: string; korean: string; english?: string; scientific?: string; rows: SummarySpecies[] };
    const groups: Group[] = [];
    for (const row of taxonomicResults) {
      const fam = row.family;
      const key = fam ? String(fam.index) : "other";
      const prev = groups.at(-1);
      if (prev && prev.key === key) prev.rows.push(row);
      else {
        groups.push({
          key,
          korean: fam ? fam.korean : "기타 · 미분류",
          english: fam?.english,
          scientific: fam?.scientific,
          rows: [row],
        });
      }
    }
    return groups;
  }, [taxonomicResults]);

  const chronoBoardItems = useMemo<BoardSpecies[]>(() => {
    const ordered = [...filtered].sort((a, b) => {
      const da = a.date ?? "9999-99-99";
      const db = b.date ?? "9999-99-99";
      if (da !== db) return da.localeCompare(db);
      return b.order - a.order;
    });
    return ordered.map((row, idx) => ({
      key: row.key,
      name: row.displayName,
      scientific: row.scientific,
      english: row.subEnglish ?? row.english,
      url: row.url,
      spotsLabel: [row.countryLabel, row.loc].filter(Boolean).join(" · "),
      date: row.date,
      badge: row.date ? `#${idx + 1} · ${row.date}` : `#${idx + 1}`,
    }));
  }, [filtered]);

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

  const activeCountryLabel = country
    ? (countryOptions.find(c => c.code === country)?.label ?? countryName(country))
    : "전세계";

  const filterLabel = [activeCountryLabel, effectiveYear ? `${effectiveYear}년` : ""].filter(Boolean).join(" · ");

  return (
    <>
      <header className="trip-top">
        <div className="brand-mark" aria-hidden="true">
          <Bird size={20} />
        </div>
        <div className="trip-info">
          <div className="title-line">
            <h1>LiferAtlas</h1>
            {lifeList.isSample && <span className="sample-pill">샘플</span>}
          </div>
          <p>
            {worldSpecies.length}종
            {countryOptions.length > 0 ? ` · ${countryOptions.length}개국` : ""}
            {` · ${periodSummary}`}
            {!lifeList.isFullExport ? " · 요약 CSV" : ""}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="primary" disabled={uploading} onClick={() => csvPicker.current?.click()}>
            <Upload size={15} />
            <span>{uploading ? "읽는 중…" : "CSV 올리기"}</span>
          </button>
          <button type="button" className="danger-ghost" onClick={onClear} title="저장된 데이터 지우기">
            <Trash2 size={15} />
            <span>데이터 지우기</span>
          </button>
        </div>
      </header>

      <input
        hidden
        ref={csvPicker}
        type="file"
        accept=".csv,text/csv"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onUploadFile(file);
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
            현재 요약 CSV(<code>ebird_world_life_list.csv</code>)를 보고 있습니다.{" "}
            <strong>MyEBirdData.csv</strong>를 올리면 정확한 GPS 좌표와 국가별 최초 관찰 기준이 모두 활성화됩니다.
          </span>
        </div>
      )}

      <section className="lifelist-summary-section">
        <div className="toolbar">
          <div className="zoom summary-tabs" role="tablist" aria-label="보기 방식">
            <button type="button" role="tab" aria-selected={tab === "list"} aria-pressed={tab === "list"} onClick={() => setTab("list")}>
              <List size={15} />목록
            </button>
            <button type="button" role="tab" aria-selected={tab === "stickers"} aria-pressed={tab === "stickers"} onClick={() => setTab("stickers")}>
              <FileImage size={15} />포스터
            </button>
            <button type="button" role="tab" aria-selected={tab === "board"} aria-pressed={tab === "board"} onClick={() => setTab("board")}>
              <LayoutGrid size={15} />사진 보드
            </button>
            <button type="button" role="tab" aria-selected={tab === "map"} aria-pressed={tab === "map"} onClick={() => setTab("map")}>
              <MapIcon size={15} />지도
            </button>
            <button type="button" role="tab" aria-selected={tab === "timeline"} aria-pressed={tab === "timeline"} onClick={() => setTab("timeline")}>
              <CalendarDays size={15} />타임라인
            </button>
          </div>
        </div>

        {tab === "map" ? (
          <Suspense fallback={<p className="sticker-loading">지도 준비 중…</p>}>
            <LifeListMap
              items={activeSpecies}
              worldTotal={worldSpecies.length}
              country={country}
              onCountryChange={setCountry}
              countryOptions={countryOptions}
              year={effectiveYear}
              onYearChange={setYear}
              yearOptions={yearOptions}
              mobileApp={mobileApp}
            />
          </Suspense>
        ) : tab === "timeline" ? (
          <LifeListTimeline
            items={activeSpecies}
            worldTotal={worldSpecies.length}
            country={country}
            onCountryChange={setCountry}
            countryOptions={countryOptions}
            weekStart={0}
            mobileApp={mobileApp}
          />
        ) : (
          <div className="bird-panel">
            <div className="bird-tools">
              <b>
                <Bird size={16} /> {filtered.length}종
              </b>
              <input
                aria-label="종 검색"
                type="search"
                placeholder="종명, 과명, 국가, 장소 검색"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
              {countryOptions.length > 0 && (
                <select aria-label="국가" value={country} onChange={e => setCountry(e.target.value)}>
                  <option value="">전세계 · {countryOptions.length}개국</option>
                  {countryOptions.map(o => (
                    <option key={o.code} value={o.code}>
                      {o.label} · {o.count}종
                    </option>
                  ))}
                </select>
              )}
              {yearOptions.length > 0 && (
                <select aria-label="연도" value={effectiveYear} onChange={e => setYear(e.target.value)}>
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
              ) : tab === "board" ? (
                <BirdPhotoBoard items={chronoBoardItems} mobileApp={mobileApp} />
              ) : tab === "stickers" ? (
                <BirdStickerPoster
                  items={stickerItems}
                  title="LiferAtlas"
                  period={periodSummary}
                  filterLabel={filterLabel}
                  mobileApp={mobileApp}
                  centerSubtitle="L I F E  L I S T"
                />
              ) : (
                familyGroups.map(group => (
                  <div className="family-group" key={group.key}>
                    {dictionary && (
                      <div className="family-header">
                        <span className="family-title">
                          <strong>{group.korean}</strong>
                          {group.english && (
                            <span className="family-sub">
                              {group.english} · <i>{group.scientific}</i>
                            </span>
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
            </div>
          </div>
        )}
      </section>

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
