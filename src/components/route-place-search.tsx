import { useEffect, useMemo, useRef, useState } from "react";
import { useLang } from "../lib/i18n";
import type { ChecklistVisit } from "../lib/life-list";
import type { RoutePoint } from "../lib/route-engine";

type AirportData = Record<string, [number, number, string]>;
type Place = RoutePoint & { detail: string };
const names: Record<string, string> = {
  ICN:"인천국제공항 Incheon", GMP:"김포국제공항 Gimpo", PUS:"김해국제공항 부산 Gimhae",
  CJU:"제주국제공항", CJJ:"청주국제공항", TAE:"대구국제공항", MWX:"무안국제공항",
  KWJ:"광주공항", USN:"울산공항", YNY:"양양국제공항", RSU:"여수공항", KPO:"포항경주공항",
  HIN:"사천공항", KUV:"군산공항", WJU:"원주공항", HND:"도쿄 하네다 Haneda", NRT:"도쿄 나리타 Tokyo",
  KIX:"오사카 간사이 Kansai", CTS:"삿포로 신치토세", FUK:"후쿠오카", TPE:"타이베이 타오위안",
  SEA:"시애틀", ANC:"앵커리지", SLC:"솔트레이크시티", SIN:"싱가포르 창이", BKK:"방콕 수완나품",
};
type Feature = { geometry?: { coordinates?: number[] }; properties?: Record<string,string> };

export function RoutePlaceSearch({ airport, visits, onPick }: {
  airport: boolean; visits: ChecklistVisit[]; onPick: (place: RoutePoint) => void;
}) {
  const { L } = useLang();
  const [query, setQuery] = useState("");
  const [airports, setAirports] = useState<AirportData>();
  const [remote, setRemote] = useState<Place[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "error" | "done">("idle");
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    if (airport) {
      setStatus("loading");
      import("../lib/route-airports.json").then(data => {
        setAirports(data.default as unknown as AirportData);
        setStatus("done");
      }).catch(() => setStatus("error"));
    }
    return () => request.current?.abort();
  }, [airport]);

  const q = query.trim().toLowerCase();
  const local = useMemo<Place[]>(() => {
    if (airport) {
      if (!airports) return [];
      const codes = q ? Object.keys(airports).filter(code =>
        code.toLowerCase().startsWith(q) || (airports[code][2] + " " + (names[code] ?? "")).toLowerCase().includes(q))
        : ["ICN", "GMP", "CJU", "PUS"];
      const rank = (code: string) => code.toLowerCase() === q ? 0 : code.toLowerCase().startsWith(q) ? 1 : 2;
      return codes.sort((a,b) => rank(a) - rank(b)).slice(0, 25).map(code => {
        const [lon, lat, city] = airports[code];
        return { label: code, lat, lon, detail: [names[code], city].filter(Boolean).join(" · ") };
      });
    }
    if (!q) return [];
    const matches = new Map<string,Place>();
    for (const v of visits) {
      if (v.lat == null || v.lon == null || !v.loc.toLowerCase().includes(q)) continue;
      matches.set(v.lat + "," + v.lon, { label: v.loc, lat: v.lat, lon: v.lon, detail: L("내 기록", "My records") });
      if (matches.size === 6) break;
    }
    return [...matches.values()];
  }, [airport, airports, visits, q, L]);

  async function search() {
    if (!q || airport || status === "loading") return;
    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    const timer = window.setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch("https://photon.komoot.io/api/?" + new URLSearchParams({ q: query.trim(), limit: "8" }), {
        signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
      });
      if (!response.ok) throw new Error();
      const data: {features: Feature[]} = await response.json();
      if (request.current !== controller) return;
      setRemote(data.features.flatMap(f => {
        const [lon, lat] = f.geometry?.coordinates ?? [];
        const p = f.properties;
        if (!p || !Number.isFinite(lat) || !Number.isFinite(lon)) return [];
        return [{ lat, lon, label: p.name || p.street || query.trim(),
          detail: [...new Set([p.city, p.state, p.country].filter(Boolean))].join(" · ") }];
      }));
      setStatus("done");
    } catch {
      if (request.current === controller) setStatus("error");
    } finally { clearTimeout(timer); }
  }

  const hint = airport ? L("공항 코드 또는 도시", "Airport code or city") : L("장소명 또는 주소", "Place or address");
  return (
    <>
      <form className="routes-search-line" onSubmit={e => { e.preventDefault(); void search(); }}>
        <input autoFocus type="search" aria-label={hint} placeholder={hint} value={query} onChange={e => {
          setQuery(e.target.value);
          if (!airport) {
            request.current?.abort();
            request.current = null;
            setRemote([]);
            setStatus("idle");
          }
        }} />
        {!airport && <button className="routes-mini-btn" disabled={!q || status === "loading"}>{L("검색", "Search")}</button>}
      </form>
      <div className="routes-airport-options" aria-live="polite">
        {[...local, ...remote].map((place,i) => (
          <button key={i} type="button" onClick={() => onPick(place)}>
            <strong>{place.label}</strong><span>{place.detail || [place.lat,place.lon].join(", ")}</span>
          </button>
        ))}
        {status === "loading" && <small>{L("불러오는 중…", "Loading…")}</small>}
        {status === "error" && <small>{L("검색에 실패했습니다. 직접 찍기를 이용해 주세요.", "Search failed. Pick on the map instead.")}</small>}
        {status === "done" && !local.length && !remote.length && <small>{L("검색 결과 없음", "No results")}</small>}
      </div>
      {!airport && <small>{L("검색 버튼을 누르면 검색어가 Photon에 전송됩니다.", "Search sends your query to Photon.")} © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a></small>}
    </>
  );
}
