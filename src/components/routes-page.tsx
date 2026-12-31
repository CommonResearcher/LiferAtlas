import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Route, Upload } from "lucide-react";
import { useLang } from "../lib/i18n";
import type { StoredLifeList } from "../lib/life-list";
import { formatYearSelection, serializeSelectedYears } from "../lib/prefs";
import "./routes-page.css";

const LifeListRoutes = lazy(() => import("./lifelist-routes"));

type Props = {
  lifeList: StoredLifeList | null;
  uploading: boolean;
  error: string;
  onUploadFile: (file: File) => void;
  onSample: () => void;
  onClear: () => void;
};

export default function RoutesPage({ lifeList, uploading, error, onUploadFile, onSample, onClear }: Props) {
  const { lang, isKo, setLang, L } = useLang();
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const [country, setCountry] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const { countries, years } = useMemo(() => {
    const codes = new Set<string>();
    const dates = new Set<string>();
    for (const visit of lifeList?.checklists ?? []) {
      const code = visit.cc?.toUpperCase() ?? "";
      if (/^[A-Z]{2}$/.test(code)) codes.add(code);
      if ((!country || code === country) && /^\d{4}/.test(visit.date)) dates.add(visit.date.slice(0, 4));
    }
    const names = new Intl.DisplayNames([lang], { type: "region" });
    const countries = [...codes].map(code => ({ code, name: names.of(code) || code }))
      .sort((a, b) => a.name.localeCompare(b.name, lang));
    return { countries, years: [...dates].sort().reverse() };
  }, [lifeList, lang, country]);
  const year = serializeSelectedYears(selected, years);

  useEffect(() => {
    document.title = L("탐조 경로 | LiferAtlas", "Birding Routes | LiferAtlas");
    function close(event: PointerEvent) {
      if (menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
    }
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [L]);

  const language = <button onClick={() => setLang(isKo ? "en" : "ko")}>{isKo ? "EN" : "한국어"}</button>;
  const upload = <button className="rp-upload" disabled={uploading} onClick={() => input.current?.click()}>
    <Upload size={16} />
    {uploading ? L("읽는 중…", "Reading…") : lifeList ? L("파일 변경", "Change file") : L("CSV 또는 ZIP 선택", "Choose CSV or ZIP")}
  </button>;
  const message = error && <p role="alert" className="rp-error">{error}</p>;

  return <>
    <input hidden type="file" ref={input} accept=".csv,.zip" onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) onUploadFile(file);
    }} />
    {lifeList ? <>
      <header className="rp-bar">
        <select aria-label={L("국가", "Country")} value={country} onChange={e => {
          setCountry(e.target.value);
          setSelected([]);
        }}>
          <option value="">{L("전 세계", "Worldwide")}</option>
          {countries.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
        </select>
        <details ref={menu} onKeyDown={e => { if (e.key === "Escape") e.currentTarget.open = false; }}>
          <summary>{formatYearSelection(year, isKo)}</summary>
          <div className="rp-years">
            <button onClick={() => setSelected([])}>{L("전체 기간", "All years")}</button>
            {years.map(y => <label key={y}>
              <input type="checkbox" checked={selected.includes(y)} onChange={() =>
                setSelected(prev => prev.includes(y) ? prev.filter(v => v !== y) : [...prev, y])} />
              {y}
            </label>)}
          </div>
        </details>
        {language}
        {upload}
        <button disabled={uploading} onClick={() => {
          if (window.confirm(L("LiferAtlas와 공유하는 저장 기록을 지울까요?", "Clear the records shared with LiferAtlas?"))) onClear();
        }}>{L("초기화", "Reset")}</button>
      </header>
      {message}
      <Suspense fallback={<p>{L("경로 준비 중…", "Loading routes…")}</p>}>
        <LifeListRoutes checklists={lifeList.checklists} isFullExport={lifeList.isFullExport}
          country={country} year={year} onUploadFile={onUploadFile} />
      </Suspense>
    </> : <section className="rp-start">
      <div className="rp-brand"><Route /> LiferAtlas {language}</div>
      <h1>{L("나의 탐조 경로", "My birding routes")}</h1>
      <p>{L("eBird MyEBirdData.csv 또는 ZIP 파일을 올리면 탐조 이동 경로와 9:16 릴스 영상을 만들 수 있어요.",
        "Upload your eBird MyEBirdData.csv or ZIP to map your birding trips and create a 9:16 video for Reels.")}</p>
      <div className="rp-actions">
        {upload}
        <button disabled={uploading} onClick={onSample}>{L("샘플 체험", "Try sample")}</button>
      </div>
      {message}
      <small>{L("파일은 이 브라우저에서만 처리됩니다.", "Your file is processed in this browser only.")}</small>
    </section>}
  </>;
}
