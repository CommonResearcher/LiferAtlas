import { useEffect, useMemo, useRef, useState } from "react";
import { Bird, Download, Shuffle, Sparkles } from "lucide-react";
import { useBirdPreview } from "./bird-preview";

export type StickerSpecies = {
  key?: string;
  name: string;
  code?: string;
  english?: string;
  scientific?: string;
  url?: string;
  chance?: number;
  spotsLabel: string;
};

export type StickerDict = {
  cdn: string;
  raw: string;
  dirs: string[];
  byCode: Record<string, [number, string]>;
};

type PackedSticker = {
  species: StickerSpecies;
  cdnUrl: string;
  rawUrl: string;
  x: number;
  y: number;
  size: number;
  rotate: number;
};

type AlphaMask = {
  grid: number;
  cells: Uint8Array;
};

const MASK_RES = 28;
const alphaMaskCache = new Map<string, AlphaMask>();

function extractAlphaMask(img: HTMLImageElement): AlphaMask | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = MASK_RES;
    canvas.height = MASK_RES;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, MASK_RES, MASK_RES);
    ctx.drawImage(img, 0, 0, MASK_RES, MASK_RES);
    const data = ctx.getImageData(0, 0, MASK_RES, MASK_RES).data;

    const raw = new Uint8Array(MASK_RES * MASK_RES);
    let any = false;
    for (let i = 0; i < MASK_RES * MASK_RES; i++) {
      if (data[i * 4 + 3] > 20) {
        raw[i] = 1;
        any = true;
      }
    }
    if (!any) return null;

    const dilated = new Uint8Array(MASK_RES * MASK_RES);
    for (let y = 0; y < MASK_RES; y++) {
      for (let x = 0; x < MASK_RES; x++) {
        if (!raw[y * MASK_RES + x]) continue;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= MASK_RES) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < MASK_RES) dilated[ny * MASK_RES + nx] = 1;
          }
        }
      }
    }
    return { grid: MASK_RES, cells: dilated };
  } catch {
    return null;
  }
}

const FALLBACK_MASK: AlphaMask = (() => {
  const cells = new Uint8Array(MASK_RES * MASK_RES);
  const c = (MASK_RES - 1) / 2;
  const r2 = (MASK_RES * 0.49) ** 2;
  for (let y = 0; y < MASK_RES; y++) {
    for (let x = 0; x < MASK_RES; x++) {
      if ((x - c) ** 2 + (y - c) ** 2 <= r2) cells[y * MASK_RES + x] = 1;
    }
  }
  return { grid: MASK_RES, cells };
})();

function hashString(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function stickerSize(chance: number | undefined, minChance: number, maxChance: number, totalCount: number) {
  const density = totalCount > 160 ? 0.78 : totalCount > 90 ? 0.88 : 1;
  if (chance == null) return Math.round(78 * density);
  const span = maxChance - minChance;
  const rel = span > 1 ? (chance - minChance) / span : chance / 100;
  const abs = chance / 100;
  const blended = rel * 0.6 + abs * 0.4;
  return Math.round((68 + Math.pow(Math.max(0, Math.min(1, blended)), 1.25) * 96) * density);
}

function packStickers(
  entries: { species: StickerSpecies; cdnUrl: string; rawUrl: string }[],
  seed: number,
  aspect: number,
  maskVersion: number,
) {
  void maskVersion;
  const withChance = entries.map(e => e.species.chance).filter((c): c is number => c != null);
  const maxChance = withChance.length ? Math.max(...withChance) : 0;
  const minChance = withChance.length ? Math.min(...withChance) : 0;

  const CELL = 5;
  const GRID_W = 560;
  const GRID_H = 560;
  const HALF_W = GRID_W >> 1;
  const HALF_H = GRID_H >> 1;
  const occ = new Uint8Array(GRID_W * GRID_H);

  const holeRX = entries.length > 40 ? 156 : 132;
  const holeRY = entries.length > 40 ? 94 : 78;
  const hgx = Math.ceil(holeRX / CELL);
  const hgy = Math.ceil(holeRY / CELL);
  for (let gy = -hgy; gy <= hgy; gy++) {
    for (let gx = -hgx; gx <= hgx; gx++) {
      if ((gx / hgx) ** 2 + (gy / hgy) ** 2 <= 1) {
        occ[(HALF_H + gy) * GRID_W + (HALF_W + gx)] = 1;
      }
    }
  }

  const placed: PackedSticker[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const maskKey = entry.species.key ?? entry.species.name;
    const size = stickerSize(entry.species.chance, minChance, maxChance, entries.length);
    const h = hashString(`${maskKey}#${seed}#${i}`);
    const baseAngle = ((h % 3600) / 3600) * Math.PI * 2;
    const dir = h & 1 ? 1 : -1;
    const rotate = ((h % 9) - 4) * 0.7;

    const mask = alphaMaskCache.get(maskKey) ?? FALLBACK_MASK;
    const spanCells = Math.max(4, Math.ceil(size / CELL));
    const halfSpan = spanCells / 2;
    const rad = (rotate * Math.PI) / 180;
    const cosR = Math.cos(-rad);
    const sinR = Math.sin(-rad);
    const offsets: number[] = [];

    for (let cy = -Math.ceil(halfSpan) - 1; cy <= Math.ceil(halfSpan) + 1; cy++) {
      for (let cx = -Math.ceil(halfSpan) - 1; cx <= Math.ceil(halfSpan) + 1; cx++) {
        const px = cx * CELL;
        const py = cy * CELL;
        const rx = px * cosR - py * sinR;
        const ry = px * sinR + py * cosR;
        const u = Math.floor((rx / size + 0.5) * mask.grid);
        const v = Math.floor((ry / size + 0.5) * mask.grid);
        if (u >= 0 && u < mask.grid && v >= 0 && v < mask.grid && mask.cells[v * mask.grid + u]) {
          offsets.push(cx, cy);
        }
      }
    }

    let foundGX = HALF_W;
    let foundGY = HALF_H;

    for (let step = 1; step < 6000; step++) {
      const theta = baseAngle + dir * step * 0.23;
      const dist = Math.sqrt(step) * 12.5;
      const gx = HALF_W + Math.round((Math.cos(theta) * dist * aspect) / CELL);
      const gy = HALF_H + Math.round((Math.sin(theta) * dist) / CELL);

      let collides = false;
      for (let k = 0; k < offsets.length; k += 2) {
        const tx = gx + offsets[k];
        const ty = gy + offsets[k + 1];
        if (tx < 2 || tx >= GRID_W - 2 || ty < 2 || ty >= GRID_H - 2 || occ[ty * GRID_W + tx]) {
          collides = true;
          break;
        }
      }
      if (!collides) {
        foundGX = gx;
        foundGY = gy;
        for (let k = 0; k < offsets.length; k += 2) {
          occ[(foundGY + offsets[k + 1]) * GRID_W + (foundGX + offsets[k])] = 1;
        }
        break;
      }
    }

    placed.push({
      ...entry,
      x: (foundGX - HALF_W) * CELL,
      y: (foundGY - HALF_H) * CELL,
      size,
      rotate,
    });
  }

  let minX = -holeRX;
  let maxX = holeRX;
  let minY = -holeRY;
  let maxY = holeRY;
  for (const b of placed) {
    const half = b.size / 2;
    if (b.x - half < minX) minX = b.x - half;
    if (b.x + half > maxX) maxX = b.x + half;
    if (b.y - half < minY) minY = b.y - half;
    if (b.y + half > maxY) maxY = b.y + half;
  }
  const pad = 28;
  const width = Math.max(460, Math.ceil(maxX - minX + pad * 2));
  const height = Math.max(380, Math.ceil(maxY - minY + pad * 2));
  const shiftX = -minX + pad;
  const shiftY = -minY + pad;

  return {
    stickers: placed.map(b => ({ ...b, x: b.x + shiftX, y: b.y + shiftY })),
    centerX: shiftX,
    centerY: shiftY,
    width,
    height,
  };
}

function loadCorsImage(cdnUrl: string, rawUrl: string): Promise<HTMLImageElement | null> {
  const tryLoad = (url: string) =>
    new Promise<HTMLImageElement | null>(resolve => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  return tryLoad(cdnUrl).then(img => img ?? tryLoad(rawUrl));
}

const INITIAL_LIMIT = 120;

let cachedStickerDict: StickerDict | null = null;
let stickerDictPromise: Promise<StickerDict | null> | null = null;

export function loadStickerDict(): Promise<StickerDict | null> {
  if (cachedStickerDict) return Promise.resolve(cachedStickerDict);
  if (!stickerDictPromise) {
    stickerDictPromise = import("../data/species-stickers.json")
      .then(mod => {
        cachedStickerDict = (mod.default ?? mod) as unknown as StickerDict;
        return cachedStickerDict;
      })
      .catch(() => null);
  }
  return stickerDictPromise;
}

export function stickerUrlsForCode(dict: StickerDict, code?: string): { cdnUrl: string; rawUrl: string } | null {
  const key = code?.toLowerCase();
  if (!key || !Object.hasOwn(dict.byCode, key)) return null;
  const [dirIdx, slug] = dict.byCode[key];
  const rel = `${dict.dirs[dirIdx]}/${slug}.webp`;
  return { cdnUrl: dict.cdn + rel, rawUrl: dict.raw + rel };
}

export function BirdStickerThumb({
  code,
  name,
  expand,
}: {
  code?: string;
  name: string;
  expand: (src: string) => void;
}) {
  const [dict, setDict] = useState<StickerDict | null>(() => cachedStickerDict);
  const [stage, setStage] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    setStage(0);
  }, [code]);

  useEffect(() => {
    if (dict || !code) return;
    let alive = true;
    loadStickerDict().then(loaded => {
      if (alive && loaded) setDict(loaded);
    });
    return () => {
      alive = false;
    };
  }, [dict, code]);

  const urls = dict ? stickerUrlsForCode(dict, code) : null;
  const src = urls ? (stage === 0 ? urls.cdnUrl : stage === 1 ? urls.rawUrl : "") : "";

  return (
    <span className="bird-sticker-thumb" aria-hidden={!src}>
      {src ? (
        <button
          type="button"
          aria-label={name + " 스티커 확대"}
          aria-haspopup="dialog"
          onClick={() => expand(src)}
        >
          <img
            src={src}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setStage(prev => (prev === 0 ? 1 : 2))}
          />
        </button>
      ) : (
        <Bird size={15} />
      )}
    </span>
  );
}

export function BirdStickerPoster({
  items,
  title,
  period,
  filterLabel,
  mobileApp,
  centerSubtitle = "L I F E  L I S T",
}: {
  items: StickerSpecies[];
  title: string;
  period: string;
  filterLabel: string;
  mobileApp: boolean;
  centerSubtitle?: string;
}) {
  const [dict, setDict] = useState<StickerDict | undefined>(() => cachedStickerDict ?? undefined);
  const [seed, setSeed] = useState(1);
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const { events, preview } = useBirdPreview();
  const [fallbackSet, setFallbackSet] = useState<Record<string, true>>({});
  const [hiddenSet, setHiddenSet] = useState<Record<string, true>>({});
  const [maskVersion, setMaskVersion] = useState(0);
  const repackTimer = useRef<number | undefined>(undefined);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(960);

  useEffect(() => {
    if (!dict) {
      loadStickerDict().then(loaded => {
        if (loaded) setDict(loaded);
      });
    }
    return () => window.clearTimeout(repackTimer.current);
  }, [dict]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setStageWidth(el.clientWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const matched = useMemo(() => {
    if (!dict) return [];
    const list: { species: StickerSpecies; cdnUrl: string; rawUrl: string }[] = [];
    for (const s of items) {
      const urls = stickerUrlsForCode(dict, s.code);
      if (!urls) continue;
      list.push({ species: s, ...urls });
    }
    return list;
  }, [dict, items]);

  const visible = useMemo(
    () => (showAll ? matched : matched.slice(0, INITIAL_LIMIT)),
    [matched, showAll],
  );

  const aspect = stageWidth < 540 ? 0.85 : 1.15;
  const packed = useMemo(
    () => packStickers(visible, seed, aspect, maskVersion),
    [visible, seed, aspect, maskVersion],
  );
  const scale = Math.min(1, stageWidth / packed.width);

  function scheduleRepack() {
    window.clearTimeout(repackTimer.current);
    repackTimer.current = window.setTimeout(() => setMaskVersion(v => v + 1), 180);
  }

  async function downloadPng() {
    if (saving || !packed.stickers.length) return;
    setSaving(true);
    try {
      const exportScale = 2;
      const footerH = 84;
      const canvas = document.createElement("canvas");
      canvas.width = packed.width * exportScale;
      canvas.height = (packed.height + footerH) * exportScale;
      const ctx = canvas.getContext("2d")!;
      ctx.scale(exportScale, exportScale);

      ctx.fillStyle = "#f7f6f2";
      ctx.fillRect(0, 0, packed.width, packed.height + footerH);

      ctx.strokeStyle = "#e6e4dc";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(12, 12, packed.width - 24, packed.height + footerH - 24);

      const loaded = new Array<HTMLImageElement | null>(packed.stickers.length).fill(null);
      let idx = 0;
      const workers = Array.from({ length: 8 }, async () => {
        while (idx < packed.stickers.length) {
          const i = idx++;
          const st = packed.stickers[i];
          loaded[i] = await loadCorsImage(st.cdnUrl, st.rawUrl);
        }
      });
      await Promise.all(workers);

      for (let i = 0; i < packed.stickers.length; i++) {
        const st = packed.stickers[i];
        const img = loaded[i];
        if (!img) continue;
        ctx.save();
        ctx.translate(st.x, st.y);
        ctx.rotate((st.rotate * Math.PI) / 180);
        ctx.drawImage(img, -st.size / 2, -st.size / 2, st.size, st.size);
        ctx.restore();
      }

      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#1a1d24";
      ctx.font = "800 72px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillText(String(visible.length), packed.centerX, packed.centerY - 16);
      ctx.font = "600 17px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillStyle = "#5c636e";
      ctx.fillText(centerSubtitle, packed.centerX, packed.centerY + 30);
      ctx.font = "500 12px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillStyle = "#818891";
      const shortTitle = title.length > 26 ? title.slice(0, 25) + "…" : title;
      ctx.fillText(shortTitle, packed.centerX, packed.centerY + 56);
      ctx.restore();

      ctx.save();
      ctx.textAlign = "center";
      ctx.font = "500 11px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillStyle = "#6e685c";
      const footer = [
        `${period} · ${filterLabel} · LiferAtlas`,
        "Stickers: Bird Album / github.com/alchaincyf/huashu-bird-sticker (CC BY 4.0)",
        "eBird / Cornell Lab과 무관한 비공식 도구 · 브라우저 로컬 처리",
      ];
      footer.forEach((line, i) =>
        ctx.fillText(line, packed.width / 2, packed.height + 16 + i * 17, packed.width - 42),
      );
      ctx.restore();

      const a = document.createElement("a");
      const safeName = `${title}-${filterLabel}`.replace(/[\\/:*?"<>|]/g, "-").slice(0, 44) || "lifer-atlas";
      a.download = `${safeName}_포스터.png`;
      a.href = canvas.toDataURL("image/png");
      a.click();
    } catch {
      alert("PNG 포스터 저장 중 오류가 발생했습니다.");
    } finally {
      setSaving(false);
    }
  }

  if (!dict) return <p className="sticker-loading">스티커 목록 불러오는 중…</p>;
  if (!matched.length) return <p className="sticker-loading">매칭되는 새 스티커가 없습니다.</p>;

  return (
    <div className="sticker-poster-wrap">
      {matched.length > INITIAL_LIMIT && (
        <div className="poster-toolbar poster-toolbar-end">
          <button type="button" onClick={() => setShowAll(v => !v)}>
            <Sparkles size={14} />
            {showAll ? `상위 ${INITIAL_LIMIT}종만` : `전체 ${matched.length}종 표시`}
          </button>
        </div>
      )}

      <div className="sticker-stage-outer" ref={stageRef} style={{ height: Math.ceil(packed.height * scale) }}>
        <div
          className="sticker-stage"
          style={{
            width: packed.width,
            height: packed.height,
            transform: `translateX(-50%) scale(${scale})`,
          }}
        >
          <div className="sticker-center" style={{ left: packed.centerX, top: packed.centerY }}>
            <div className="sticker-center-num">{visible.length}</div>
            <div className="sticker-center-sub">{centerSubtitle.replaceAll(" ", "")}</div>
            <div className="sticker-center-trip">{filterLabel}</div>
          </div>

          {packed.stickers.map(st => {
            const key = st.species.key ?? st.species.name;
            if (hiddenSet[key]) return null;
            const src = fallbackSet[key] ? st.rawUrl : st.cdnUrl;
            const subEnglish = st.species.english && st.species.english !== st.species.name ? st.species.english : undefined;
            const label = [st.species.name, subEnglish, st.species.scientific].filter(Boolean).join(" · ");
            const style = {
              left: st.x - st.size / 2,
              top: st.y - st.size / 2,
              width: st.size,
              height: st.size,
              "--rot": `${st.rotate}deg`,
            } as React.CSSProperties;
            const img = (
              <img
                src={src}
                alt={st.species.name}
                loading="lazy"
                crossOrigin="anonymous"
                onLoad={e => {
                  if (!alphaMaskCache.has(key)) {
                    const mask = extractAlphaMask(e.currentTarget);
                    if (mask) {
                      alphaMaskCache.set(key, mask);
                      scheduleRepack();
                    }
                  }
                }}
                onError={() => {
                  if (!fallbackSet[key]) setFallbackSet(prev => ({ ...prev, [key]: true }));
                  else setHiddenSet(prev => ({ ...prev, [key]: true }));
                }}
              />
            );
            return st.species.url ? (
              <a
                key={key}
                className="sticker-item"
                href={st.species.url}
                style={style}
                target={mobileApp ? undefined : "_blank"}
                rel="noopener noreferrer"
                aria-label={label}
                {...events(st.species)}
              >
                {img}
              </a>
            ) : (
              <div key={key} className="sticker-item" style={style} aria-label={label} {...events(st.species)}>
                {img}
              </div>
            );
          })}
        </div>
      </div>

      <div className="sticker-toolbar-actions">
        <button type="button" className="board-shuffle" onClick={() => setSeed(s => s + 1)}>
          <Shuffle size={14} />배치 섞기
        </button>
        <button type="button" className="primary" disabled={saving} onClick={downloadPng}>
          <Download size={14} />
          {saving ? "PNG 생성 중…" : "PNG 저장"}
        </button>
      </div>
      {preview}

      <p className="bird-board-credit">
        스티커 출처:{" "}
        <a href="https://birdalbum.com/" target="_blank" rel="noopener noreferrer">Bird Album</a> /{" "}
        <a href="https://github.com/alchaincyf/huashu-bird-sticker" target="_blank" rel="noopener noreferrer">huashu-bird-sticker</a>{" "}
        (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>)
      </p>
    </div>
  );
}
