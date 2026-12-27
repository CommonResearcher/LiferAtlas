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
import { useLang } from "../lib/i18n";
import type { SummarySpecies } from "./lifelist-summary";

const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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
  selectedYear = "",
  weekStart = 0,
  mobileApp,
  settingsOpen = false,
  onCloseSettings,
}: {
  items: SummarySpecies[];
  selectedYear?: string;
  weekStart?: number;
  mobileApp: boolean;
  settingsOpen?: boolean;
  onCloseSettings?: () => void;
}) {
  const { isKo, L } = useLang();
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
    const pickedYear = selectedYear ? Number(selectedYear) : 0;
    const minYear = pickedYear || Number(minIso.slice(0, 4));
    const minMonth = Number(minIso.slice(5, 7));
    const maxDataYear = Number(maxIso.slice(0, 4));
    const maxDataMonth = Number(maxIso.slice(5, 7));
    const topYear = pickedYear || Math.max(todayYear, maxDataYear);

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
          ? pickedYear
            ? y === todayYear
              ? Math.max(todayMonth, maxDataMonth)
              : 12
            : Math.max(y === todayYear ? todayMonth : 1, y === maxDataYear ? maxDataMonth : 1)
          : 12;
      const bottomMonth = y === minYear ? (pickedYear ? 1 : minMonth) : 1;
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
  }, [items, selectedYear, onlyActiveMonths, reverseOrder]);

  const weekdays = isKo
    ? Array.from(weekStart ? "월화수목금토일" : "일월화수목금토")
    : weekStart
      ? ["M", "T", "W", "T", "F", "S", "S"]
      : ["S", "M", "T", "W", "T", "F", "S"];

  const stickerPxFor = (sp: SummarySpecies) => {
    const cm = speciesSizeCm(sizes, sp.code, refSizeCm);
    const factor = relativeSizeFactor(cm, refSizeCm, sizeWeight);
    return Math.max(14, Math.min(240, Math.round(stickerSize * factor)));
  };

  return (
    <div className="tl-wrap" style={{ "--tl-sticker": `${stickerSize}px` } as React.CSSProperties}>
      {/* Desktop collapsible settings bar (shown on > 640px when Settings is toggled open) */}
      {settingsOpen && (
        <div className="tl-toolbar tl-toolbar-desktop">
          {years.length > 1 && (
            <div className="tl-year-jumps" role="navigation" aria-label={L("연도 바로가기", "Jump to year")}>
              {years.map(y => (
                <button
                  key={y.year}
                  type="button"
                  onClick={() =>
                    document.getElementById(`tl-year-${y.year}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }
                >
                  <b>{y.year}</b>
                  <small>{isKo ? `${y.total}종` : y.total}</small>
                </button>
              ))}
            </div>
          )}

          <label className="lifelist-size-control">
            <span>{L("크기", "Size")}</span>
            <input
              type="range"
              aria-label={L("스티커 크기", "Sticker size")}
              min={24}
              max={96}
              step={4}
              value={stickerSize}
              onChange={e => setStickerSize(Number(e.target.value))}
            />
          </label>

          <label className="lifelist-size-control">
            <span>{L("실제 크기", "Real Scale")}</span>
            <input
              type="range"
              aria-label={L("타임라인 실제 크기 반영", "Real-world size ratio")}
              min={0}
              max={100}
              step={5}
              value={sizeWeight}
              onChange={e => setSizeWeight(Number(e.target.value))}
            />
          </label>

          <label className="chance-filter">
            <input type="checkbox" checked={reverseOrder} onChange={e => setReverseOrder(e.target.checked)} />
            <span>{L("최신순 (역순)", "Newest first")}</span>
          </label>

          <label className="chance-filter">
            <input type="checkbox" checked={onlyActiveMonths} onChange={e => setOnlyActiveMonths(e.target.checked)} />
            <span>{L("관찰 있는 달만", "Active months only")}</span>
          </label>

          {undatedCount > 0 && (
            <small className="tl-undated">
              {isKo ? `날짜 미상 ${undatedCount}종 제외` : `${undatedCount} undated excluded`}
            </small>
          )}
        </div>
      )}

      {!years.length ? (
        <div className="tl-empty">
          <p>{L("조건에 맞는 날짜별 관찰 기록이 없습니다.", "No dated observations match this filter.")}</p>
        </div>
      ) : (
        <div className="tl-years">
          {years.map(y => (
            <div key={y.year} id={`tl-year-${y.year}`} className="tl-year">
              <header className="tl-year-head">
                <h2>{y.year}</h2>
                <span>
                  {isKo
                    ? `${y.total}종 · ${y.activeDays}일`
                    : `${y.total} species · ${y.activeDays} ${y.activeDays === 1 ? "day" : "days"}`}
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
                        <strong>{isKo ? `${y.year}년 ${month}월` : `${EN_MONTHS[month - 1]} ${y.year}`}</strong>
                        {monthTotal > 0 && <span>{isKo ? `${monthTotal}종` : `${monthTotal} sp.`}</span>}
                      </div>
                      <div className="tl-weekdays">
                        {weekdays.map((w, idx) => (
                          <span key={`${w}-${idx}`} data-day={idx === 0 && !weekStart ? "일" : idx === 6 && !weekStart ? "토" : w}>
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
                                aria-label={
                                  isKo
                                    ? `${iso} · 새 관찰 ${list.length}종`
                                    : `${iso} · ${list.length} new lifers`
                                }
                                title={`${iso} · ${list
                                  .map(s => s.displayName)
                                  .slice(0, 6)
                                  .join(", ")}${
                                  list.length > 6
                                    ? isKo
                                      ? ` 외 ${list.length - 6}종`
                                      : ` +${list.length - 6} more`
                                    : ""
                                }`}
                                onClick={() => setPickedDay({ iso, list })}
                              >
                                <span className="tl-day-top">
                                  <span className="tl-day-num">{dayNum}</span>
                                  {list.length > 1 && (
                                    <span className="tl-day-count">
                                      {isKo ? `${list.length}종` : list.length}
                                    </span>
                                  )}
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
      {settingsOpen && (
        <div className="mobile-bottom-sheet" role="region" aria-label={L("타임라인 설정", "Timeline options")}>
          <header>
            <strong>{L("타임라인 설정", "Timeline Options")}</strong>
            <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={onCloseSettings}>
              <X size={16} />
            </button>
          </header>
          <div className="mobile-bottom-sheet-body">
            {years.length > 1 && (
              <div className="settings-group-block">
                <h4>{L("연도 바로가기", "Jump to Year")}</h4>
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
                      <small>{isKo ? `${y.total}종` : y.total}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="settings-group-block">
              <label className="settings-slider-row settings-slider-compact">
                <span>{L("크기", "Size")}</span>
                <input
                  type="range"
                  aria-label={L("타임라인 설정 스티커 크기", "Sticker size")}
                  min={24}
                  max={96}
                  step={4}
                  value={stickerSize}
                  onChange={e => setStickerSize(Number(e.target.value))}
                />
              </label>

              <label className="settings-slider-row settings-slider-compact">
                <span>{L("실제 크기", "Real Scale")}</span>
                <input
                  type="range"
                  aria-label={L("타임라인 설정 실제 크기 반영", "Real-world size ratio")}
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
                <span>{L("최신순 (역순)", "Newest first")}</span>
              </label>
              <label className="chance-filter">
                <input
                  type="checkbox"
                  checked={onlyActiveMonths}
                  onChange={e => setOnlyActiveMonths(e.target.checked)}
                />
                <span>{L("관찰 있는 달만", "Active months only")}</span>
              </label>
            </div>
            {undatedCount > 0 && (
              <small className="tl-undated">
                {isKo ? `날짜 미상 ${undatedCount}종 제외` : `${undatedCount} undated excluded`}
              </small>
            )}
          </div>
        </div>
      )}

      {typeof document !== "undefined" &&
        createPortal(
          <dialog
            ref={dialogRef}
            className="tl-day-dialog"
            aria-label={
              pickedDay
                ? isKo
                  ? `${pickedDay.iso} 신규 관찰 종`
                  : `New lifers on ${pickedDay.iso}`
                : L("신규 관찰 종", "New lifers")
            }
            onClose={() => setPickedDay(null)}
            onClick={e => {
              if (e.target === e.currentTarget) setPickedDay(null);
            }}
          >
            {pickedDay && (
              <>
                <header className="row">
                  <h2>
                    {pickedDay.iso} · {isKo ? `${pickedDay.list.length}종` : `${pickedDay.list.length} species`}
                  </h2>
                  <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={() => setPickedDay(null)}>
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
                              aria-label={L("eBird 체크리스트", "eBird checklist")}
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
