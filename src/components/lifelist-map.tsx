import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Bird, ExternalLink, LocateFixed, Maximize2, Minimize2, X } from "lucide-react";
import { loadStickerDict, stickerUrlsForCode, type StickerDict } from "./bird-stickers";
import { coordsForRegion } from "../lib/region-coords";
import type { SummarySpecies } from "./lifelist-summary";

type GeoPoint = { lat: number; lon: number; exact: boolean };
type MapStyleId = "blank" | "terrain" | "satellite" | "soft" | "osm";

const MAP_STYLE_KEY = "lifer-atlas-map-style-v1";
const OSM_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>';
const ESRI_ATTR = "Tiles &copy; Esri";

const MAP_STYLES: Record<MapStyleId, { label: string; url: string; attribution: string; maxZoom: number }> = {
  blank: {
    label: "미니멀 백지도",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_ATTR,
    maxZoom: 16,
  },
  terrain: {
    label: "자연 지형도",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Terrain_Base/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_ATTR,
    maxZoom: 13,
  },
  satellite: {
    label: "위성 지도",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics",
    maxZoom: 18,
  },
  soft: {
    label: "부드러운 지도",
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: 19,
  },
  osm: {
    label: "OpenStreetMap",
    url: OSM_URL,
    attribution: OSM_ATTR,
    maxZoom: 19,
  },
};

function loadMapStyle(): MapStyleId {
  if (typeof window === "undefined") return "blank";
  try {
    const saved = localStorage.getItem(MAP_STYLE_KEY);
    if (saved && saved in MAP_STYLES) return saved as MapStyleId;
  } catch {}
  return "blank";
}

type Cluster = {
  id: string;
  lat: number;
  lon: number;
  items: SummarySpecies[];
  lead: SummarySpecies;
  exact: boolean;
};

export default function LifeListMap({
  items,
  worldTotal,
  country,
  onCountryChange,
  countryOptions,
  year,
  onYearChange,
  yearOptions,
  mobileApp,
}: {
  items: SummarySpecies[];
  worldTotal: number;
  country: string;
  onCountryChange: (code: string) => void;
  countryOptions: { code: string; label: string; count: number }[];
  year: string;
  onYearChange: (y: string) => void;
  yearOptions: [string, number][];
  mobileApp: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const [dict, setDict] = useState<StickerDict | null>(null);
  const [stickerSize, setStickerSize] = useState(() =>
    typeof window !== "undefined" && window.innerWidth <= 640 ? 52 : 80,
  );
  const [mapStyle, setMapStyle] = useState<MapStyleId>(loadMapStyle);
  const [fullscreen, setFullscreen] = useState(false);
  const [selectedCluster, setSelectedCluster] = useState<Cluster | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    loadStickerDict().then(loaded => {
      if (loaded) setDict(loaded);
    });
  }, []);

  useEffect(() => {
    const syncNative = () => {
      if (!document.fullscreenElement && panelRef.current?.dataset.nativeFs === "1") {
        delete panelRef.current.dataset.nativeFs;
        setFullscreen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && fullscreen && !document.fullscreenElement) setFullscreen(false);
    };
    document.addEventListener("fullscreenchange", syncNative);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", syncNative);
      window.removeEventListener("keydown", onKey);
    };
  }, [fullscreen]);

  useEffect(() => {
    const timer = window.setTimeout(() => mapRef.current?.invalidateSize(), 60);
    return () => window.clearTimeout(timer);
  }, [fullscreen]);

  useEffect(
    () => () => {
      if (panelRef.current && document.fullscreenElement === panelRef.current) {
        document.exitFullscreen().catch(() => {});
      }
    },
    [],
  );

  async function toggleFullscreen() {
    const el = panelRef.current;
    if (fullscreen) {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {}
      }
      if (el) delete el.dataset.nativeFs;
      setFullscreen(false);
      return;
    }
    setFullscreen(true);
    if (el?.requestFullscreen) {
      try {
        await el.requestFullscreen();
        el.dataset.nativeFs = "1";
      } catch {
        // Fallback to fixed full-viewport CSS mode (e.g., iOS Safari)
      }
    }
  }

  const located = useMemo(() => {
    const filtered = year ? items.filter(i => i.date?.slice(0, 4) === year) : items;
    const out: { item: SummarySpecies; point: GeoPoint }[] = [];
    for (const item of filtered) {
      if (typeof item.lat === "number" && typeof item.lon === "number") {
        out.push({ item, point: { lat: item.lat, lon: item.lon, exact: true } });
        continue;
      }
      const reg = coordsForRegion(item.sp);
      if (reg) {
        out.push({ item, point: { lat: reg[0], lon: reg[1], exact: false } });
      }
    }
    return out;
  }, [items, year]);

  useLayoutEffect(() => {
    if (!host.current) return;
    const m = L.map(host.current, {
      attributionControl: true,
      zoomControl: true,
      worldCopyJump: true,
      minZoom: 0.5,
      zoomSnap: 0.25,
    });
    mapRef.current = m;
    m.attributionControl.setPrefix(false);
    layerRef.current = L.layerGroup().addTo(m);
    m.on("click", () => setSelectedCluster(null));
    m.setView([25, 120], 3, { animate: false });
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(host.current);
    return () => {
      ro.disconnect();
      tileRef.current = null;
      m.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    setFailed(false);
    tileRef.current?.remove();
    const cfg = MAP_STYLES[mapStyle];
    const layer = L.tileLayer(cfg.url, {
      maxZoom: cfg.maxZoom,
      attribution: cfg.attribution,
    });
    layer.on("tileerror", () => setFailed(true));
    layer.addTo(m);
    tileRef.current = layer;
    try {
      localStorage.setItem(MAP_STYLE_KEY, mapStyle);
    } catch {}
  }, [mapStyle]);

  function fitView() {
    const m = mapRef.current;
    if (!m || !located.length) return;
    const pad = window.innerWidth <= 640 ? 24 : 44;
    const bounds = L.latLngBounds(located.map(e => L.latLng(e.point.lat, e.point.lon)));
    if (bounds.isValid()) {
      m.fitBounds(bounds, { padding: [pad, pad], maxZoom: country ? 11 : 5, animate: false });
    }
  }

  const lastFitKey = useRef("");
  useEffect(() => {
    const fitKey = `${country}|${year}|${located.length}`;
    if (lastFitKey.current === fitKey) return;
    lastFitKey.current = fitKey;
    setSelectedCluster(null);
    if (located.length) fitView();
  }, [country, year, located.length]);

  const clusters = useMemo<Cluster[]>(() => {
    if (!located.length) return [];
    const buckets = new Map<string, { latSum: number; lonSum: number; exact: boolean; items: SummarySpecies[] }>();
    for (const { item, point } of located) {
      const key = item.locId
        ? `id:${item.locId.toUpperCase()}`
        : `pt:${point.lat.toFixed(4)},${point.lon.toFixed(4)}`;
      const b = buckets.get(key) ?? { latSum: 0, lonSum: 0, exact: false, items: [] };
      b.latSum += point.lat;
      b.lonSum += point.lon;
      b.exact = b.exact || point.exact;
      b.items.push(item);
      buckets.set(key, b);
    }

    const result: Cluster[] = [];
    for (const [id, b] of buckets) {
      const sorted = [...b.items].sort(
        (a, c) => (c.date || "").localeCompare(a.date || "") || a.displayName.localeCompare(c.displayName, "ko"),
      );
      const withSticker = dict ? sorted.find(s => Boolean(stickerUrlsForCode(dict, s.code))) : undefined;
      result.push({
        id,
        lat: b.latSum / b.items.length,
        lon: b.lonSum / b.items.length,
        items: sorted,
        lead: withSticker ?? sorted[0],
        exact: b.exact,
      });
    }
    return result;
  }, [located, dict]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const makeStickerImg = (sp: SummarySpecies, sizePx: number) => {
      const urls = dict ? stickerUrlsForCode(dict, sp.code) : null;
      if (urls) {
        const img = document.createElement("img");
        img.src = urls.cdnUrl;
        img.alt = sp.displayName;
        img.title = sp.displayName;
        img.width = sizePx;
        img.height = sizePx;
        img.style.width = `${sizePx}px`;
        img.style.height = `${sizePx}px`;
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        img.onerror = () => {
          if (img.src !== urls.rawUrl) img.src = urls.rawUrl;
          else img.style.display = "none";
        };
        return img;
      }
      const fallback = document.createElement("span");
      fallback.className = "lifelist-map-pin-fallback";
      fallback.style.width = `${Math.round(sizePx * 0.74)}px`;
      fallback.style.height = `${Math.round(sizePx * 0.74)}px`;
      fallback.textContent = sp.displayName.slice(0, 2);
      return fallback;
    };

    for (const cluster of clusters) {
      const total = cluster.items.length;
      const node = document.createElement("button");
      node.type = "button";
      node.className = total > 1 ? "lifelist-map-pin lifelist-map-ring" : "lifelist-map-pin";
      node.setAttribute(
        "aria-label",
        total > 1 ? `${cluster.lead.loc || cluster.lead.displayName} · ${total}종` : cluster.lead.displayName,
      );

      let boxSize = stickerSize;

      if (total === 1) {
        node.style.width = `${stickerSize}px`;
        node.style.height = `${stickerSize}px`;
        node.appendChild(makeStickerImg(cluster.lead, stickerSize));
      } else {
        const ordered = dict
          ? [
              ...cluster.items.filter(s => Boolean(stickerUrlsForCode(dict, s.code))),
              ...cluster.items.filter(s => !stickerUrlsForCode(dict, s.code)),
            ]
          : cluster.items;

        const shown = ordered;
        const n = shown.length;

        const restVisualSize = Math.max(16, Math.round(stickerSize * 0.7));
        const maxRestR = Math.max(0, (stickerSize * 2 - restVisualSize) / 2);
        const goldenAngle = Math.PI * (3 - Math.sqrt(5));

        const itemsPos: { sp: SummarySpecies; rx: number; ry: number; hx: number; hy: number }[] = [];
        if (n === 2) {
          const restOff = Math.min(maxRestR, restVisualSize * 0.34);
          const hoverOff = stickerSize * 0.36;
          itemsPos.push({ sp: shown[0], rx: -restOff, ry: 0, hx: -hoverOff, hy: 0 });
          itemsPos.push({ sp: shown[1], rx: restOff, ry: 0, hx: hoverOff, hy: 0 });
        } else if (n === 3) {
          const restR = Math.min(maxRestR, restVisualSize * 0.38);
          const hoverR = stickerSize * 0.4;
          shown.forEach((sp, i) => {
            const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
            itemsPos.push({
              sp,
              rx: Math.cos(a) * restR,
              ry: Math.sin(a) * restR,
              hx: Math.cos(a) * hoverR,
              hy: Math.sin(a) * hoverR,
            });
          });
        } else {
          const denom = Math.sqrt(n - 1);
          shown.forEach((sp, i) => {
            const a = i * goldenAngle;
            const rRest = i === 0 ? 0 : maxRestR * (Math.sqrt(i) / denom);
            const rHover = i === 0 ? 0 : stickerSize * 0.5 * Math.sqrt(i);
            itemsPos.push({
              sp,
              rx: Math.cos(a) * rRest,
              ry: Math.sin(a) * rRest,
              hx: Math.cos(a) * rHover,
              hy: Math.sin(a) * rHover,
            });
          });
        }

        const restRadius = itemsPos.reduce((m, p) => Math.max(m, Math.hypot(p.rx, p.ry)), 0);
        boxSize = Math.ceil(restRadius * 2 + restVisualSize);
        node.style.width = `${boxSize}px`;
        node.style.height = `${boxSize}px`;

        for (const p of itemsPos) {
          const slot = document.createElement("span");
          slot.className = "lifelist-map-rosette-item";
          slot.style.width = `${stickerSize}px`;
          slot.style.height = `${stickerSize}px`;
          slot.style.setProperty("--rx", `${p.rx.toFixed(1)}px`);
          slot.style.setProperty("--ry", `${p.ry.toFixed(1)}px`);
          slot.style.setProperty("--hx", `${p.hx.toFixed(1)}px`);
          slot.style.setProperty("--hy", `${p.hy.toFixed(1)}px`);
          slot.appendChild(makeStickerImg(p.sp, stickerSize));
          node.appendChild(slot);
        }
      }

      const marker = L.marker([cluster.lat, cluster.lon], {
        zIndexOffset: total > 1 ? Math.min(300, total) : 0,
        icon: L.divIcon({
          className: "lifelist-map-icon",
          html: node,
          iconSize: [boxSize, boxSize],
          iconAnchor: [boxSize / 2, boxSize / 2],
        }),
      });
      marker.on("click", e => {
        L.DomEvent.stopPropagation(e);
        setSelectedCluster(cluster);
      });
      marker.addTo(layer);
    }
  }, [clusters, dict, stickerSize]);

  return (
    <div ref={panelRef} className="lifelist-map-panel" data-fullscreen={fullscreen || undefined}>
      <div className="lifelist-map-controls">
        <b className="lifelist-bar-count">
          <Bird size={16} /> {located.length}종
        </b>
        <select aria-label="국가" value={country} onChange={e => onCountryChange(e.target.value)}>
          <option value="">전세계 · {worldTotal}종</option>
          {countryOptions.map(o => (
            <option key={o.code} value={o.code}>
              {o.label} · {o.count}종
            </option>
          ))}
        </select>

        {yearOptions.length > 0 && (
          <select aria-label="연도" value={year} onChange={e => onYearChange(e.target.value)}>
            <option value="">모든 연도</option>
            {yearOptions.map(([y, cnt]) => (
              <option key={y} value={y}>
                {y}년 · {cnt}종
              </option>
            ))}
          </select>
        )}

        <select
          aria-label="지도 스타일"
          value={mapStyle}
          onChange={e => setMapStyle(e.target.value as MapStyleId)}
        >
          {(Object.entries(MAP_STYLES) as [MapStyleId, { label: string }][]).map(([id, cfg]) => (
            <option key={id} value={id}>
              {cfg.label}
            </option>
          ))}
        </select>

        <label className="lifelist-size-control">
          <span>크기</span>
          <input
            type="range"
            aria-label="스티커 크기"
            min={24}
            max={120}
            step={4}
            value={stickerSize}
            onChange={e => setStickerSize(Number(e.target.value))}
          />
          <small>{stickerSize}px</small>
        </label>

        <button type="button" onClick={fitView} disabled={!located.length}>
          <LocateFixed size={14} />화면 맞춤
        </button>

        <button type="button" aria-pressed={fullscreen} onClick={() => void toggleFullscreen()}>
          {fullscreen ? (
            <>
              <Minimize2 size={14} />전체 화면 닫기
            </>
          ) : (
            <>
              <Maximize2 size={14} />전체 화면
            </>
          )}
        </button>
      </div>

      {failed && <p role="status" className="map-notice">지도 타일을 불러오지 못했습니다. 네트워크를 확인하세요.</p>}

      <div className="lifelist-map-stage" data-map-style={mapStyle}>
        <div ref={host} className="lifelist-map-canvas" />

        {selectedCluster && (
          <aside className="lifelist-map-sheet" aria-label="선택 위치 관찰 종">
            <header>
              <div className="min-w-0">
                <strong>{selectedCluster.lead.loc || selectedCluster.lead.countryLabel || "관찰 위치"}</strong>
                <small>
                  {selectedCluster.items.length}종
                  {selectedCluster.lead.countryLabel ? ` · ${selectedCluster.lead.countryLabel}` : ""}
                  {!selectedCluster.exact ? " · 지역 기준" : ""}
                </small>
              </div>
              <button
                type="button"
                className="plain"
                aria-label="닫기"
                onClick={() => setSelectedCluster(null)}
              >
                <X size={16} />
              </button>
            </header>
            <ul>
              {selectedCluster.items.map(sp => {
                const urls = dict ? stickerUrlsForCode(dict, sp.code) : null;
                return (
                  <li key={sp.key}>
                    <span className="lifelist-sheet-thumb">
                      {urls ? (
                        <img src={urls.cdnUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
                      ) : (
                        <Bird size={16} />
                      )}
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
                      <div className="lifelist-sheet-meta">
                        {sp.date && <time>{sp.date}</time>}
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
                );
              })}
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}
