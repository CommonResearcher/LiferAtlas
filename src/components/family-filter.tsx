import { useEffect, useMemo, useRef, useState } from "react";
import { Bird, Check, Filter, X } from "lucide-react";
import { useLang } from "../lib/i18n";
import { loadStickerDict, stickerUrlsForCode, type StickerDict } from "./bird-stickers";
import type { SummarySpecies } from "./lifelist-summary";
import type { FamilyInfo } from "../lib/species-lookup";

type FamilyOption = {
  key: string;
  index: number;
  korean?: string;
  english?: string;
  scientific?: string;
  count: number;
  iconUrls: { cdnUrl: string; rawUrl: string } | null;
};

function FamilyStickerIcon({
  urls,
  label,
}: {
  urls: { cdnUrl: string; rawUrl: string } | null;
  label: string;
}) {
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    setStage(0);
  }, [urls?.cdnUrl, urls?.rawUrl]);

  if (!urls || stage === 2) {
    return (
      <span className="family-filter-icon-fallback" aria-hidden="true">
        <Bird size={18} />
      </span>
    );
  }
  return (
    <img
      src={stage === 0 ? urls.cdnUrl : urls.rawUrl}
      alt={label}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setStage(prev => (prev === 0 ? 1 : 2))}
    />
  );
}

export const familyKey = (family?: FamilyInfo) => family ? String(family.index) : "other";

export function FamilyFilter({ rows, selectedFamilies, setSelectedFamilies, count }: {
  rows: SummarySpecies[];
  selectedFamilies: string[] | null;
  setSelectedFamilies: React.Dispatch<React.SetStateAction<string[] | null>>;
  count: number;
}) {
  const { L, isKo, lang } = useLang();
  const [dict, setDict] = useState<StickerDict | null>(null);
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [familyQuery, setFamilyQuery] = useState("");
  const familyDialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (familyModalOpen && !dict) void loadStickerDict().then(setDict);
  }, [familyModalOpen, dict]);

  useEffect(() => {
    const el = familyDialogRef.current;
    if (!el) return;
    if (familyModalOpen && !el.open) el.showModal();
    else if (!familyModalOpen && el.open) el.close();
  }, [familyModalOpen]);

  const familyOptions = useMemo<FamilyOption[]>(() => {
    const mapByKey = new Map<string, FamilyOption>();
    for (const { family: fam, code } of rows) {
      const urls = dict ? stickerUrlsForCode(dict, code) : null;
      const key = familyKey(fam);
      const existing = mapByKey.get(key);
      if (existing) {
        existing.count += 1;
        if (!existing.iconUrls && urls) existing.iconUrls = urls;
      } else {
        mapByKey.set(key, {
          key,
          index: fam ? fam.index : Number.POSITIVE_INFINITY,
          korean: fam ? (isKo && fam.korean ? fam.korean : undefined) : L("기타 · 미분류", "Other / Unclassified"),
          english: fam?.english || undefined,
          scientific: fam?.scientific || undefined,
          count: 1,
          iconUrls: urls,
        });
      }
    }
    return [...mapByKey.values()].sort((a, b) => {
      if (a.index !== b.index) return a.index - b.index;
      const al = a.korean || a.english || a.scientific || "";
      const bl = b.korean || b.english || b.scientific || "";
      return al.localeCompare(bl, lang);
    });
  }, [rows, dict, isKo, lang, L]);

  const selectedFamilySet = useMemo(
    () => (selectedFamilies === null ? null : new Set(selectedFamilies)),
    [selectedFamilies],
  );

  const checkedFamilyCount = useMemo(() => {
    if (selectedFamilySet === null) return familyOptions.length;
    let count = 0;
    for (const f of familyOptions) {
      if (selectedFamilySet.has(f.key)) count++;
    }
    return count;
  }, [familyOptions, selectedFamilySet]);

  const isFamilyFiltered = selectedFamilySet !== null;

  const visibleFamilyOptions = useMemo(() => {
    const q = familyQuery.trim().toLowerCase();
    if (!q) return familyOptions;
    return familyOptions.filter(
      f =>
        (f.korean && f.korean.toLowerCase().includes(q)) ||
        (f.english && f.english.toLowerCase().includes(q)) ||
        (f.scientific && f.scientific.toLowerCase().includes(q)),
    );
  }, [familyOptions, familyQuery]);

  const toggleFamily = (key: string) => {
    setSelectedFamilies(prev => {
      if (prev === null) {
        return familyOptions.map(f => f.key).filter(k => k !== key);
      }
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      if (familyOptions.length > 0 && familyOptions.every(f => next.has(f.key))) {
        return null;
      }
      return [...next];
    });
  };

  const selectAllFamilies = () => {
    setSelectedFamilies(null);
  };

  const clearAllFamilies = () => {
    setSelectedFamilies([]);
  };


  const hasPartialSelection = checkedFamilyCount < familyOptions.length;
  const label = hasPartialSelection
    ? (isKo ? `${checkedFamilyCount}과 선택` : `${checkedFamilyCount} families`)
    : L("모든 과", "All Families");
  return <>
    <button type="button" className="toolbar-filter-btn toolbar-filter-family"
      aria-label={L("과 필터", "Filter Families")} aria-haspopup="dialog"
      aria-expanded={familyModalOpen} data-filtered={hasPartialSelection}
      title={label} onClick={() => setFamilyModalOpen(true)}>
      <Filter size={14} />
      <span className="toolbar-family-label">{label}</span>
      {hasPartialSelection && <span className="toolbar-family-count" aria-hidden="true">{checkedFamilyCount}</span>}
    </button>
    <dialog
      ref={familyDialogRef}
      className="map-family-dialog"
      aria-label={L("과 필터", "Filter Families")}
      onClose={() => {
        setFamilyModalOpen(false);
        setFamilyQuery("");
      }}
      onClick={e => {
        if (e.target === e.currentTarget) setFamilyModalOpen(false);
      }}
    >
      {familyModalOpen && (
        <>
          <header className="map-family-dialog-head">
            <div className="min-w-0">
              <h2>{L("과 필터", "Filter Families")}</h2>
              <small>
                {isKo
                  ? `${checkedFamilyCount}/${familyOptions.length}과 선택 · ${count}종 표시`
                  : `${checkedFamilyCount}/${familyOptions.length} families · ${count} species`}
              </small>
            </div>
            <button
              type="button"
              className="plain"
              aria-label={L("닫기", "Close")}
              onClick={() => setFamilyModalOpen(false)}
            >
              <X size={18} />
            </button>
          </header>

          <div className="map-family-dialog-tools">
            <input
              type="search"
              aria-label={L("과 이름 검색", "Search families")}
              placeholder={L("과 이름 검색", "Search families")}
              value={familyQuery}
              onChange={e => setFamilyQuery(e.target.value)}
            />
            <div className="map-family-bulk-btns">
              <button
                type="button"
                disabled={!isFamilyFiltered}
                onClick={selectAllFamilies}
              >
                {L("전체 선택", "Select All")}
              </button>
              <button
                type="button"
                disabled={checkedFamilyCount === 0}
                onClick={clearAllFamilies}
              >
                {L("전체 해제", "Clear All")}
              </button>
            </div>
          </div>

          <div className="map-family-scroll">
            <div className="map-family-grid" role="group" aria-label={L("과 목록", "Families")}>
              {visibleFamilyOptions.length === 0 ? (
                <p className="map-family-empty">{L("일치하는 과가 없습니다.", "No matching families.")}</p>
              ) : (
                visibleFamilyOptions.map(fam => {
                  const checked = selectedFamilySet === null || selectedFamilySet.has(fam.key);
                  const primaryLabel = fam.korean || fam.english || fam.scientific || L("기타 · 미분류", "Other / Unclassified");
                  const titleParts = [
                    fam.korean,
                    fam.english,
                    fam.scientific ? `(${fam.scientific})` : "",
                  ].filter(Boolean);
                  return (
                    <button
                      key={fam.key}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      title={titleParts.join(" · ")}
                      className={checked ? "family-filter-card is-checked" : "family-filter-card"}
                      onClick={() => toggleFamily(fam.key)}
                    >
                      <span className="family-filter-check" aria-hidden="true">
                        {checked && <Check size={11} strokeWidth={3} />}
                      </span>
                      <span className="family-filter-icon">
                        <FamilyStickerIcon urls={fam.iconUrls} label={primaryLabel} />
                      </span>
                      <span className="family-filter-name" lang={fam.korean && isKo ? undefined : "en"}>
                        {primaryLabel}
                      </span>
                      {fam.scientific && primaryLabel !== fam.scientific && (
                        <span className="family-filter-sci" lang="la">
                          {fam.scientific}
                        </span>
                      )}
                      <span className="family-filter-count">{isKo ? `${fam.count}종` : fam.count}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <footer className="map-family-dialog-foot">
            <button
              type="button"
              className="primary"
              onClick={() => setFamilyModalOpen(false)}
            >
              {isKo ? `확인 (${count}종)` : `Apply (${count})`}
            </button>
          </footer>
        </>
      )}
    </dialog>
  </>;
}
