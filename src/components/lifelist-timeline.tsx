import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bird, ExternalLink, X } from "lucide-react";
import { loadStickerDict, stickerUrlsForCode, type StickerDict } from "./bird-stickers";
import {
  getCachedSizeDict,
  loadSizeDict,
  medianSizeCm,
  relativeSizeFactor,
  speciesSizeCm,
  type SizeDict,
} from "../lib/species-sizes";
import { loadBoolPref, loadNumberPref, savePref } from "../lib/prefs";
import type { SummarySpecies } from "./lifelist-summary";

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function firstWeekday(year: number, month: number, weekStart: number) {
  const dow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return ((dow - weekStart + 7) % 7) + 1;
}

function StickerMini({
  code,
  name,
  dict,
}: {
  code?: string;
  name: string;
  dict: StickerDict | null;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const urls = dict ? stickerUrlsForCode(dict, code) : null;
  const [inView, setInView] = useState(false);
  const [stage, setStage] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    setStage(0);
  }, [code]);

  useEffect(() => {
    if (!urls) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        setInView(entries.some(e => e.isIntersecting));
      },
      { rootMargin: "420px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [urls?.cdnUrl, urls?.rawUrl]);

  const src = urls && inView ? (stage === 0 ? urls.cdnUrl : stage === 1 ? urls.rawUrl : "") : "";

  return (
    <span ref={ref} className="tl-sticker-slot" title={name}>
      {src ? (
        <img
          src={src}
          alt={name}
          title={name}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setStage(prev => (prev === 0 ? 1 : 2))}
        />
      ) : (
        <span className="tl-sticker-fallback" title={name}>
          <Bird size={12} />
        </span>
      )}
    </span>
  );
}

export function LifeListTimeline({
  items,
  worldTotal,
  country,
  onCountryChange,
  countryOptions,
  weekStart = 0,
  mobileApp,
  mobileSettingsOpen = false,
  onCloseMobileSettings,
}: {
  items: SummarySpecies[];
  worldTotal: number;
  country: string;
  onCountryChange: (code: string) => void;
  countryOptions: { code: string; label: string; count: number }[];
  weekStart?: number;
  mobileApp: boolean;
  mobileSettingsOpen?: boolean;
  onCloseMobileSettings?: () => void;
}) {
  const [dict, setDict] = useState<StickerDict | null>(null);
  const [sizes, setSizes] = useState<SizeDict | null>(() => getCachedSizeDict());
  const [onlyActiveMonths, setOnlyActiveMonths] = useState(() => loadBoolPref("timeline.onlyActiveMonths", false));
  const [reverseOrder, setReverseOrder] = useState(() => loadBoolPref("timeline.reverseOrder", true));
  const [stickerSize, setStickerSize] = useState(() =>
    Math.round(
      loadNumberPref(
        "timeline.stickerSize",
        typeof window !== "undefined" && window.innerWidth <= 640 ? 40 : 60,
        24,
        96,
      ),
    ),
  );
  const [sizeWeight, setSizeWeight] = useState(() => Math.round(loadNumberPref("timeline.sizeWeight", 50, 0, 100)));

  useEffect(() => {
    savePref("timeline.onlyActiveMonths", onlyActiveMonths);
    savePref("timeline.reverseOrder", reverseOrder);
    savePref("timeline.stickerSize", stickerSize);
    savePref("timeline.sizeWeight", sizeWeight);
  }, [onlyActiveMonths, reverseOrder, stickerSize, sizeWeight]);
  const [pickedDay, setPickedDay] = useState<{ iso: string; list: SummarySpecies[] } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    loadStickerDict().then(loaded => {
      if (loaded) setDict(loaded);
    });
    loadSizeDict().then(loaded => {
      if (loaded) setSizes(loaded);
    });
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (pickedDay && !el.open) el.showModal();
    else if (!pickedDay && el.open) el.close();
  }, [pickedDay]);

  const refSizeCm = useMemo(() => {
    if (!items.length) return 24;
    return medianSizeCm(items.map(sp => speciesSizeCm(sizes, sp.code)));
  }, [items, sizes]);

  const { byDate, years, undatedCount } = useMemo(() => {
    const dateMap = new Map<string, SummarySpecies[]>();
    let undated = 0;
    let minIso = "";
    let maxIso = "";
    for (const item of items) {
      if (!item.date || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) {
        undated++;
        continue;
      }
      const list = dateMap.get(item.date) ?? [];
      list.push(item);
      dateMap.set(item.date, list);
      if (!minIso || item.date < minIso) minIso = item.date;
      if (!maxIso || item.date > maxIso) maxIso = item.date;
    }

    if (!minIso || !maxIso) {
      return {
        byDate: dateMap,
        years: [] as { year: number; total: number; activeDays: number; months: number[] }[],
        undatedCount: undated,
      };
    }

    const now = new Date();
    const todayYear = now.getFullYear();
    const todayMonth = now.getMonth() + 1;
    const minYear = Number(minIso.slice(0, 4));
    const minMonth = Number(minIso.slice(5, 7));
    const maxDataYear = Number(maxIso.slice(0, 4));
    const maxDataMonth = Number(maxIso.slice(5, 7));
    const topYear = Math.max(todayYear, maxDataYear);

    const yearList: number[] = [];
    if (reverseOrder) {
      for (let y = topYear; y >= minYear; y--) yearList.push(y);
    } else {
      for (let y = minYear; y <= topYear; y++) yearList.push(y);
    }

    const yearBlocks: { year: number; total: number; activeDays: number; months: number[] }[] = [];
    for (const y of yearList) {
      const topMonth =
        y === topYear
          ? Math.max(y === todayYear ? todayMonth : 1, y === maxDataYear ? maxDataMonth : 1)
          : 12;
      const bottomMonth = y === minYear ? minMonth : 1;
      const monthSeq: number[] = [];
      if (reverseOrder) {
        for (let m = topMonth; m >= bottomMonth; m--) monthSeq.push(m);
      } else {
        for (let m = bottomMonth; m <= topMonth; m++) monthSeq.push(m);
      }

      let total = 0;
      let activeDays = 0;
      const months: number[] = [];
      for (const m of monthSeq) {
        const prefix = `${y}-${String(m).padStart(2, "0")}-`;
        let mCount = 0;
        for (const [d, list] of dateMap) {
          if (d.startsWith(prefix)) {
            mCount += list.length;
            activeDays++;
          }
        }
        total += mCount;
        if (!onlyActiveMonths || mCount > 0) months.push(m);
      }
      if (!onlyActiveMonths || months.length > 0) {
        yearBlocks.push({ year: y, total, activeDays, months });
      }
    }
    return { byDate: dateMap, years: yearBlocks, undatedCount: undated };
  }, [items, onlyActiveMonths, reverseOrder]);

  const weekdays = Array.from(weekStart ? "월화수목금토일" : "일월화수목금토");

  const stickerPxFor = (sp: SummarySpecies) => {
    const cm = speciesSizeCm(sizes, sp.code, refSizeCm);
    const factor = relativeSizeFactor(cm, refSizeCm, sizeWeight);
    return Math.max(14, Math.min(240, Math.round(stickerSize * factor)));
  };

  return (
    <div className="tl-wrap" style={{ "--tl-sticker": `${stickerSize}px` } as React.CSSProperties}>
      {/* Desktop full toolbar (shown on > 640px) */}
      <div className="tl-toolbar tl-toolbar-desktop">
        {countryOptions.length > 0 && (
          <select aria-label="국가" value={country} onChange={e => onCountryChange(e.target.value)}>
            <option value="">전세계 · {worldTotal}종</option>
            {countryOptions.map(o => (
              <option key={o.code} value={o.code}>
                {o.label} · {o.count}종
              </option>
            ))}
          </select>
        )}

        <div className="tl-year-jumps" role="navigation" aria-label="연도 바로가기">
          {years.map(y => (
            <button
              key={y.year}
              type="button"
              onClick={() =>
                document.getElementById(`tl-year-${y.year}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              <b>{y.year}</b>
              <small>{y.total}종</small>
            </button>
          ))}
        </div>

        <label className="lifelist-size-control">
          <span>크기</span>
          <input
            type="range"
            aria-label="스티커 크기"
            min={24}
            max={96}
            step={4}
            value={stickerSize}
            onChange={e => setStickerSize(Number(e.target.value))}
          />
        </label>

        <label className="lifelist-size-control">
          <span>실제 크기</span>
          <input
            type="range"
            aria-label="타임라인 실제 크기 반영"
            min={0}
            max={100}
            step={5}
            value={sizeWeight}
            onChange={e => setSizeWeight(Number(e.target.value))}
          />
        </label>

        <label className="chance-filter">
          <input type="checkbox" checked={reverseOrder} onChange={e => setReverseOrder(e.target.checked)} />
          <span>최신순 (역순)</span>
        </label>

        <label className="chance-filter">
          <input type="checkbox" checked={onlyActiveMonths} onChange={e => setOnlyActiveMonths(e.target.checked)} />
          <span>관찰 있는 달만</span>
        </label>

        {undatedCount > 0 && <small className="tl-undated">날짜 미상 {undatedCount}종 제외</small>}
      </div>

      {!years.length ? (
        <div className="tl-empty">
          <p>조건에 맞는 날짜별 관찰 기록이 없습니다.</p>
        </div>
      ) : (
        <div className="tl-years">
          {years.map(y => (
            <div key={y.year} id={`tl-year-${y.year}`} className="tl-year">
              <header className="tl-year-head">
                <h2>{y.year}</h2>
                <span>
                  {y.total}종 · {y.activeDays}일
                </span>
              </header>
              <div className="tl-months">
                {y.months.map(month => {
                  const count = daysInMonth(y.year, month);
                  const startOffset = firstWeekday(y.year, month, weekStart) - 1;
                  const ym = `${y.year}-${String(month).padStart(2, "0")}`;
                  let monthTotal = 0;

                  const totalSlots = Math.ceil((startOffset + count) / 7) * 7;
                  type DayCell = { dayNum: number; iso: string; list: SummarySpecies[] } | null;
                  const weeks: DayCell[][] = [];
                  for (let slot = 0; slot < totalSlots; slot += 7) {
                    const week: DayCell[] = [];
                    for (let col = 0; col < 7; col++) {
                      const dayNum = slot + col - startOffset + 1;
                      if (dayNum < 1 || dayNum > count) {
                        week.push(null);
                      } else {
                        const iso = `${ym}-${String(dayNum).padStart(2, "0")}`;
                        const list = byDate.get(iso) ?? [];
                        monthTotal += list.length;
                        week.push({ dayNum, iso, list });
                      }
                    }
                    weeks.push(week);
                  }
                  if (reverseOrder) weeks.reverse();

                  return (
                    <article key={ym} className="tl-month" data-empty={monthTotal === 0 || undefined}>
                      <div className="tl-month-head">
                        <strong>
                          {y.year}년 {month}월
                        </strong>
                        {monthTotal > 0 && <span>{monthTotal}종</span>}
                      </div>
                      <div className="tl-weekdays">
                        {weekdays.map(w => (
                          <span key={w} data-day={w}>
                            {w}
                          </span>
                        ))}
                      </div>
                      <div className="tl-days">
                        {weeks.flatMap((week, wIdx) =>
                          week.map((cell, cIdx) => {
                            if (!cell) {
                              return (
                                <div key={`${ym}-pad-${wIdx}-${cIdx}`} className="tl-day tl-day-pad" aria-hidden="true" />
                              );
                            }
                            const { dayNum, iso, list } = cell;
                            if (!list.length) {
                              return (
                                <div key={iso} className="tl-day">
                                  <span className="tl-day-num">{dayNum}</span>
                                </div>
                              );
                            }
                            return (
                              <button
                                key={iso}
                                type="button"
                                className="tl-day tl-day-hit"
                                data-multi={list.length > 1 || undefined}
                                aria-label={`${iso} · 새 관찰 ${list.length}종`}
                                title={`${iso} · ${list
                                  .map(s => s.displayName)
                                  .slice(0, 6)
                                  .join(", ")}${list.length > 6 ? ` 외 ${list.length - 6}종` : ""}`}
                                onClick={() => setPickedDay({ iso, list })}
                              >
                                <span className="tl-day-top">
                                  <span className="tl-day-num">{dayNum}</span>
                                  {list.length > 1 && <span className="tl-day-count">{list.length}종</span>}
                                </span>
                                <span className="tl-day-stickers" data-single={list.length === 1 || undefined}>
                                  {list.map(sp => {
                                    const px = stickerPxFor(sp);
                                    return (
                                      <span
                                        key={sp.key}
                                        className="tl-sticker-cell"
                                        style={{ "--tl-item-size": `${px}px` } as React.CSSProperties}
                                      >
                                        <StickerMini code={sp.code} name={sp.displayName} dict={dict} />
                                      </span>
                                    );
                                  })}
                                </span>
                              </button>
                            );
                          }),
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Mobile bottom-half live settings dock */}
      {mobileSettingsOpen && (
        <div className="mobile-bottom-sheet" role="region" aria-label="타임라인 설정">
          <header>
            <strong>타임라인 설정</strong>
            <button type="button" className="plain" aria-label="닫기" onClick={onCloseMobileSettings}>
              <X size={16} />
            </button>
          </header>
          <div className="mobile-bottom-sheet-body">
            {countryOptions.length > 0 && (
              <label className="settings-field">
                <span>국가</span>
                <select aria-label="타임라인 설정 국가" value={country} onChange={e => onCountryChange(e.target.value)}>
                  <option value="">전세계 · {worldTotal}종</option>
                  {countryOptions.map(o => (
                    <option key={o.code} value={o.code}>
                      {o.label} · {o.count}종
                    </option>
                  ))}
                </select>
              </label>
            )}

            {years.length > 0 && (
              <div className="settings-group-block">
                <h4>연도 바로가기</h4>
                <div className="tl-year-jumps">
                  {years.map(y => (
                    <button
                      key={y.year}
                      type="button"
                      onClick={() =>
                        document
                          .getElementById(`tl-year-${y.year}`)
                          ?.scrollIntoView({ behavior: "smooth", block: "start" })
                      }
                    >
                      <b>{y.year}</b>
                      <small>{y.total}종</small>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="settings-group-block">
              <label className="settings-slider-row settings-slider-compact">
                <span>크기</span>
                <input
                  type="range"
                  aria-label="타임라인 설정 스티커 크기"
                  min={24}
                  max={96}
                  step={4}
                  value={stickerSize}
                  onChange={e => setStickerSize(Number(e.target.value))}
                />
              </label>

              <label className="settings-slider-row settings-slider-compact">
                <span>실제 크기</span>
                <input
                  type="range"
                  aria-label="타임라인 설정 실제 크기 반영"
                  min={0}
                  max={100}
                  step={5}
                  value={sizeWeight}
                  onChange={e => setSizeWeight(Number(e.target.value))}
                />
              </label>
            </div>

            <div className="tl-mobile-checks">
              <label className="chance-filter">
                <input type="checkbox" checked={reverseOrder} onChange={e => setReverseOrder(e.target.checked)} />
                <span>최신순 (역순)</span>
              </label>
              <label className="chance-filter">
                <input
                  type="checkbox"
                  checked={onlyActiveMonths}
                  onChange={e => setOnlyActiveMonths(e.target.checked)}
                />
                <span>관찰 있는 달만</span>
              </label>
            </div>
            {undatedCount > 0 && <small className="tl-undated">날짜 미상 {undatedCount}종 제외</small>}
          </div>
        </div>
      )}

      {typeof document !== "undefined" &&
        createPortal(
          <dialog
            ref={dialogRef}
            className="tl-day-dialog"
            aria-label={pickedDay ? `${pickedDay.iso} 신규 관찰 종` : "신규 관찰 종"}
            onClose={() => setPickedDay(null)}
            onClick={e => {
              if (e.target === e.currentTarget) setPickedDay(null);
            }}
          >
            {pickedDay && (
              <>
                <header className="row">
                  <h2>
                    {pickedDay.iso} · {pickedDay.list.length}종
                  </h2>
                  <button type="button" className="plain" aria-label="닫기" onClick={() => setPickedDay(null)}>
                    <X size={18} />
                  </button>
                </header>
                <ul className="tl-day-list">
                  {pickedDay.list.map(sp => (
                    <li key={sp.key}>
                      <span className="lifelist-sheet-thumb">
                        <StickerMini code={sp.code} name={sp.displayName} dict={dict} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="lifelist-sheet-name">
                          {sp.url ? (
                            <a href={sp.url} target={mobileApp ? undefined : "_blank"} rel="noopener noreferrer">
                              {sp.displayName}
                            </a>
                          ) : (
                            <span>{sp.displayName}</span>
                          )}
                        </div>
                        {sp.subEnglish && (
                          <div className="lifelist-sheet-sub" lang="en">
                            {sp.subEnglish}
                          </div>
                        )}
                        {sp.scientific && <i className="block text-xs text-slate-500">{sp.scientific}</i>}
                        <div className="lifelist-sheet-meta">
                          {sp.countryLabel && <span>{sp.countryLabel}</span>}
                          {sp.loc && <span>{sp.loc}</span>}
                          {sp.subId && (
                            <a
                              href={`https://ebird.org/checklist/${sp.subId}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label="eBird 체크리스트"
                            >
                              <ExternalLink size={12} />
                            </a>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </dialog>,
          document.body,
        )}
    </div>
  );
}
