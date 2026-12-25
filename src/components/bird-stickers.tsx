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

    // 1-cell morphological dilation to keep a clean visual margin around beaks, tails, and claws.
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
  const r2 = (MASK_RES * 0.48) ** 2;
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

// Standard 9:16 smartphone aspect ratio (540 x 960 logical -> 1080 x 1920 Full HD PNG).
const POSTER_W = 540;
const POSTER_H = 960;
const FOOTER_BAND = 56;
const PAD = 16;
const CELL = 3;
const GRID_W = POSTER_W / CELL; // 180
const GRID_H = POSTER_H / CELL; // 320

const STICKER_TOP = PAD;
const STICKER_BOTTOM = POSTER_H - FOOTER_BAND - 8;
const CENTER_X = POSTER_W / 2;
const CENTER_Y = Math.round((STICKER_TOP + STICKER_BOTTOM) / 2);

// Rectangular 9:16 alpha-mask packing using 2D R2 low-discrepancy targets:
// Evenly fills all 4 edges & corners of the 9:16 phone rectangle around the center title
// with zero alpha-mask overlap for any species count and any shuffle seed.
function packRectStickers(
  entries: { species: StickerSpecies; cdnUrl: string; rawUrl: string }[],
  seed: number,
  maskVersion: number,
) {
  void maskVersion;
  const n = entries.length;
  if (!n) {
    return {
      stickers: [] as PackedSticker[],
      centerX: CENTER_X,
      centerY: CENTER_Y,
      width: POSTER_W,
      height: POSTER_H,
    };
  }

  const holeHalfW = n > 60 ? 100 : 108;
  const holeHalfH = n > 60 ? 68 : 76;
  const usableW = POSTER_W - PAD * 2;
  const usableH = STICKER_BOTTOM - STICKER_TOP;
  const usableArea = usableW * usableH - holeHalfW * 2 * (holeHalfH * 2);

  // Shuffle placement order deterministically per seed so "배치 섞기" rearranges the full rectangle.
  const ordered = [...entries].sort((a, b) => {
    const ka = hashString(`${a.species.key ?? a.species.name}#ord#${seed}`);
    const kb = hashString(`${b.species.key ?? b.species.name}#ord#${seed}`);
    return ka - kb;
  });

  const minGX = Math.ceil(PAD / CELL);
  const maxGX = Math.floor((POSTER_W - PAD) / CELL);
  const minGY = Math.ceil(STICKER_TOP / CELL);
  const maxGY = Math.floor(STICKER_BOTTOM / CELL);
  const centerGX = Math.round(CENTER_X / CELL);
  const centerGY = Math.round(CENTER_Y / CELL);

  // Precompute 2D candidate grid covering the entire 9:16 sticker area (3-cell = 9px pitch).
  const candX: number[] = [];
  const candY: number[] = [];
  for (let gy = minGY + 2; gy <= maxGY - 2; gy += 3) {
    for (let gx = minGX + 2; gx <= maxGX - 2; gx += 3) {
      candX.push(gx);
      candY.push(gy);
    }
  }
  const candCount = candX.length;

  // R2 low-discrepancy constants (plastic ratio) for uniform organic spread across the 9:16 box.
  const A1 = 0.7548776662466927;
  const A2 = 0.5698402909980532;
  const seedOffX = ((hashString(`sx#${seed}`) % 10000) / 10000);
  const seedOffY = ((hashString(`sy#${seed}`) % 10000) / 10000);

  const initialBase = Math.max(36, Math.min(134, Math.sqrt(usableArea / (n * 0.84))));

  const attemptPack = (baseSize: number): { placed: PackedSticker[]; allFit: boolean } => {
    const occ = new Uint8Array(GRID_W * GRID_H);

    // Reserve generous central rounded rectangle for typography.
    const hgx0 = Math.max(0, Math.floor((CENTER_X - holeHalfW) / CELL));
    const hgx1 = Math.min(GRID_W - 1, Math.ceil((CENTER_X + holeHalfW) / CELL));
    const hgy0 = Math.max(0, Math.floor((CENTER_Y - holeHalfH) / CELL));
    const hgy1 = Math.min(GRID_H - 1, Math.ceil((CENTER_Y + holeHalfH) / CELL));
    const cornerR = 18 / CELL;
    for (let gy = hgy0; gy <= hgy1; gy++) {
      for (let gx = hgx0; gx <= hgx1; gx++) {
        const rx = Math.max(0, Math.abs(gx - centerGX) - (holeHalfW / CELL - cornerR));
        const ry = Math.max(0, Math.abs(gy - centerGY) - (holeHalfH / CELL - cornerR));
        if (rx * rx + ry * ry <= cornerR * cornerR) {
          occ[gy * GRID_W + gx] = 1;
        }
      }
    }

    const placed: PackedSticker[] = [];
    let allFit = true;

    for (let i = 0; i < ordered.length; i++) {
      const entry = ordered[i];
      const maskKey = entry.species.key ?? entry.species.name;
      const h = hashString(`${maskKey}#${seed}#${i}`);
      const sizeJitter = 0.93 + ((h % 15) / 14) * 0.14;
      const size = Math.max(24, Math.round(baseSize * sizeJitter));
      const rotate = (((h >>> 5) % 9) - 4) * 0.7;

      const mask = alphaMaskCache.get(maskKey) ?? FALLBACK_MASK;
      const halfSpan = size / (2 * CELL);
      const rad = (rotate * Math.PI) / 180;
      const cosR = Math.cos(-rad);
      const sinR = Math.sin(-rad);
      const offsets: number[] = [];

      const lim = Math.ceil(halfSpan) + 1;
      for (let cy = -lim; cy <= lim; cy++) {
        for (let cx = -lim; cx <= lim; cx++) {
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

      // Compute uniform 2D R2 target inside the 9:16 rectangle (pushing out if target lands in center hole).
      const ux = (seedOffX + (i + 1) * A1) % 1;
      const uy = (seedOffY + (i + 1) * A2) % 1;
      const margin = Math.max(4, Math.ceil(halfSpan * 0.72));
      const tMinX = minGX + margin;
      const tMaxX = Math.max(tMinX, maxGX - margin);
      const tMinY = minGY + margin;
      const tMaxY = Math.max(tMinY, maxGY - margin);
      let targetGX = tMinX + ux * (tMaxX - tMinX);
      let targetGY = tMinY + uy * (tMaxY - tMinY);

      if (Math.abs(targetGX - centerGX) < holeHalfW / CELL && Math.abs(targetGY - centerGY) < holeHalfH / CELL) {
        targetGY = targetGY < centerGY ? Math.max(tMinY, centerGY - holeHalfH / CELL - margin * 0.7) : Math.min(tMaxY, centerGY + holeHalfH / CELL + margin * 0.7);
      }

      // Find the closest non-colliding candidate cell to (targetGX, targetGY) across the ENTIRE 9:16 grid.
      let bestGX = -1;
      let bestGY = -1;
      let bestDist2 = Number.POSITIVE_INFINITY;

      for (let idx = 0; idx < candCount; idx++) {
        const gx = candX[idx];
        const gy = candY[idx];
        const dx = gx - targetGX;
        const dy = gy - targetGY;
        const d2 = dx * dx + dy * dy;
        if (d2 >= bestDist2) continue;

        let collides = false;
        for (let k = 0; k < offsets.length; k += 2) {
          const tx = gx + offsets[k];
          const ty = gy + offsets[k + 1];
          if (tx < minGX || tx > maxGX || ty < minGY || ty > maxGY || occ[ty * GRID_W + tx]) {
            collides = true;
            break;
          }
        }
        if (!collides) {
          bestGX = gx;
          bestGY = gy;
          bestDist2 = d2;
        }
      }

      if (bestGX < 0) {
        allFit = false;
        break;
      }

      for (let k = 0; k < offsets.length; k += 2) {
        occ[(bestGY + offsets[k + 1]) * GRID_W + (bestGX + offsets[k])] = 1;
      }

      placed.push({
        ...entry,
        x: bestGX * CELL,
        y: bestGY * CELL,
        size,
        rotate,
      });
    }

    return { placed, allFit };
  };

  let scaleFactor = 1;
  let result = attemptPack(initialBase);
  for (let retry = 0; retry < 8 && !result.allFit; retry++) {
    scaleFactor *= 0.88;
    result = attemptPack(initialBase * scaleFactor);
  }

  return {
    stickers: result.placed,
    centerX: CENTER_X,
    centerY: CENTER_Y,
    width: POSTER_W,
    height: POSTER_H,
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

const INITIAL_LIMIT = 240;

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
  const [stageWidth, setStageWidth] = useState(420);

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

  const packed = useMemo(
    () => packRectStickers(visible, seed, maskVersion),
    [visible, seed, maskVersion],
  );
  const scale = stageWidth / packed.width;

  function scheduleRepack() {
    window.clearTimeout(repackTimer.current);
    repackTimer.current = window.setTimeout(() => setMaskVersion(v => v + 1), 180);
  }

  async function downloadPng() {
    if (saving || !packed.stickers.length) return;
    setSaving(true);
    try {
      // Exact 9:16 Full HD phone wallpaper resolution: 1080 x 1920
      const exportScale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = packed.width * exportScale; // 1080
      canvas.height = packed.height * exportScale; // 1920
      const ctx = canvas.getContext("2d")!;
      ctx.scale(exportScale, exportScale);

      // Clean warm off-white poster paper background
      ctx.fillStyle = "#f7f6f2";
      ctx.fillRect(0, 0, packed.width, packed.height);

      ctx.strokeStyle = "#e4e1d8";
      ctx.lineWidth = 1.25;
      ctx.strokeRect(10, 10, packed.width - 20, packed.height - 20);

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

      // Center typography
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#1a1d24";
      ctx.font = "800 58px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillText(String(visible.length), packed.centerX, packed.centerY - 14);
      ctx.font = "600 13px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillStyle = "#5c636e";
      ctx.fillText(centerSubtitle, packed.centerX, packed.centerY + 23);
      ctx.font = "500 11px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillStyle = "#818891";
      const label = `${filterLabel} · ${period}`;
      ctx.fillText(label.length > 32 ? label.slice(0, 31) + "…" : label, packed.centerX, packed.centerY + 43);
      ctx.restore();

      // Embedded 9:16 bottom attribution band
      ctx.save();
      ctx.strokeStyle = "#e6e3da";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(22, packed.height - FOOTER_BAND + 2);
      ctx.lineTo(packed.width - 22, packed.height - FOOTER_BAND + 2);
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.font = "500 9px Arial, 'Noto Sans CJK KR', sans-serif";
      ctx.fillStyle = "#6e685c";
      const footer = [
        `${title} · Stickers: Bird Album / huashu-bird-sticker (CC BY 4.0)`,
        "eBird / Cornell Lab과 무관한 비공식 도구 · 브라우저 로컬 처리",
      ];
      footer.forEach((line, i) =>
        ctx.fillText(line, packed.width / 2, packed.height - FOOTER_BAND + 20 + i * 15, packed.width - 36),
      );
      ctx.restore();

      const a = document.createElement("a");
      const safeName = `${title}-${filterLabel}`.replace(/[\\/:*?"<>|]/g, "-").slice(0, 44) || "lifer-atlas";
      a.download = `${safeName}_9x16_포스터.png`;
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
      <div className="sticker-toolbar-actions sticker-toolbar-top">
        <button type="button" className="board-shuffle" onClick={() => setSeed(s => s + 1)}>
          <Shuffle size={14} />배치 섞기
        </button>
        <button type="button" className="primary" disabled={saving} onClick={downloadPng}>
          <Download size={14} />
          {saving ? "PNG 생성 중…" : "PNG 저장 (9:16)"}
        </button>
        {matched.length > INITIAL_LIMIT && (
          <button type="button" onClick={() => setShowAll(v => !v)}>
            <Sparkles size={14} />
            {showAll ? `${INITIAL_LIMIT}종만` : `전체 ${matched.length}종`}
          </button>
        )}
      </div>

      <div
        className="sticker-stage-outer sticker-stage-phone"
        ref={stageRef}
        style={{ height: Math.ceil(packed.height * scale) }}
      >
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

          <div className="sticker-stage-footer">
            <span>{title} · Bird Album / huashu-bird-sticker (CC BY 4.0)</span>
            <span>eBird 비공식 도구 · 브라우저 로컬 처리</span>
          </div>
        </div>
      </div>

      {preview}

      <p className="bird-board-credit">
        9:16 스마트폰 배경화면 비율 (1080×1920 PNG) · 스티커 출처:{" "}
        <a href="https://birdalbum.com/" target="_blank" rel="noopener noreferrer">Bird Album</a> /{" "}
        <a href="https://github.com/alchaincyf/huashu-bird-sticker" target="_blank" rel="noopener noreferrer">huashu-bird-sticker</a>{" "}
        (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>)
      </p>
    </div>
  );
}
