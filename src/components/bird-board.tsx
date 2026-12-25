import { useEffect, useMemo, useRef, useState } from "react";
import { Bird } from "lucide-react";
import { useBirdPreview } from "./bird-preview";

export type BoardSpecies = {
  key?: string;
  name: string;
  scientific?: string;
  english?: string;
  url?: string;
  spotsLabel: string;
  date?: string;
  badge?: string;
};

type PhotoResult = { src: string; original?: string; page?: string } | null;
type StoredPhoto = { src: string; original?: string; page?: string; savedAt: number };

const photoCache = new Map<string, PhotoResult>();
const pendingPromises = new Map<string, Promise<PhotoResult>>();
const STORAGE_KEY = "lifer-atlas-wiki-bird-photos-v1";
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
let storageLoaded = false;

function loadStorageCache() {
  if (storageLoaded || typeof window === "undefined") return;
  storageLoaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    const now = Date.now();
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw)) {
        const entry = v as Partial<StoredPhoto> | null;
        if (entry && typeof entry.src === "string" && typeof entry.savedAt === "number" && now - entry.savedAt < CACHE_TTL_MS) {
          photoCache.set(k, { src: entry.src, original: entry.original, page: entry.page });
        }
      }
    }
  } catch {}
}

function saveStorageCache() {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const stored: Record<string, StoredPhoto> = {};
    for (const [k, v] of [...photoCache.entries()].slice(-600)) {
      if (v?.src) stored[k] = { src: v.src, original: v.original, page: v.page, savedAt: now };
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {}
}

const queue: (() => void)[] = [];
let activeCount = 0;
const MAX_CONCURRENCY = 6;

function runQueued<T>(task: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = () => {
      activeCount++;
      task()
        .then(resolve, reject)
        .finally(() => {
          activeCount--;
          const next = queue.shift();
          if (next) next();
        });
    };
    if (activeCount < MAX_CONCURRENCY) start();
    else queue.push(start);
  });
}

async function fetchWikiSummary(lang: "en" | "ko", title: string): Promise<PhotoResult> {
  const clean = title.trim();
  if (!clean) return null;
  const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(clean.replaceAll(" ", "_"))}`;
  try {
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const data = await res.json();
    const src: string | undefined = data?.thumbnail?.source || data?.originalimage?.source;
    if (!src || typeof src !== "string") return null;
    return { src, original: data?.originalimage?.source, page: data?.content_urls?.desktop?.page };
  } catch {
    return null;
  }
}

export function photoKeyOf(species: Pick<BoardSpecies, "name" | "scientific" | "english">) {
  return (species.scientific || species.english || species.name).toLowerCase();
}

export function loadBirdPhoto(species: Pick<BoardSpecies, "name" | "scientific" | "english">): Promise<PhotoResult> {
  loadStorageCache();
  const key = photoKeyOf(species);
  if (photoCache.has(key)) return Promise.resolve(photoCache.get(key) ?? null);
  const existing = pendingPromises.get(key);
  if (existing) return existing;
  const promise = runQueued(async () => {
    let found: PhotoResult = null;
    if (species.scientific) found = await fetchWikiSummary("en", species.scientific);
    if (!found && species.english) found = await fetchWikiSummary("en", species.english);
    if (!found && species.name && species.name !== species.english) {
      found = await fetchWikiSummary(/[가-힣]/.test(species.name) ? "ko" : "en", species.name);
    }
    photoCache.set(key, found);
    saveStorageCache();
    return found;
  }).finally(() => {
    pendingPromises.delete(key);
  });
  pendingPromises.set(key, promise);
  return promise;
}

function hashString(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function fallbackHue(name: string) {
  return 155 + (hashString(name) % 55);
}

export function BirdThumb({
  name,
  scientific,
  english,
  expand,
}: Pick<BoardSpecies, "name" | "scientific" | "english"> & {
  expand: (image: { name: string; src: string; original?: string }) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const key = photoKeyOf({ name, scientific, english });
  const [photo, setPhoto] = useState<PhotoResult | undefined>(() => {
    loadStorageCache();
    return photoCache.has(key) ? photoCache.get(key) ?? null : undefined;
  });
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
    loadStorageCache();
    if (photoCache.has(key)) {
      setPhoto(photoCache.get(key) ?? null);
      return;
    }
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const trigger = () => {
      loadBirdPhoto({ name, scientific, english }).then(res => {
        if (alive) setPhoto(res);
      });
    };
    if (typeof IntersectionObserver === "undefined") {
      trigger();
      return () => {
        alive = false;
      };
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          observer.disconnect();
          trigger();
        }
      },
      { rootMargin: "160px 0px" },
    );
    observer.observe(el);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [key, name, scientific, english]);

  const hue = fallbackHue(name);
  const showImg = !!photo?.src && !broken;
  return (
    <span
      ref={ref}
      className="bird-thumb"
      aria-hidden={!showImg}
      style={showImg ? undefined : { background: `linear-gradient(145deg, hsl(${hue} 42% 93%), hsl(${hue + 14} 38% 84%))` }}
    >
      {showImg ? (
        <button
          type="button"
          aria-label={name + " 사진 확대"}
          aria-haspopup="dialog"
          onClick={() => expand({ name, src: photo.src, original: photo.original })}
        >
          <img src={photo.src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        </button>
      ) : (
        <Bird size={16} />
      )}
    </span>
  );
}

const MAIN_PAGE_SIZE = 80;

export function BirdPhotoBoard({
  items,
  mobileApp,
}: {
  items: BoardSpecies[];
  mobileApp: boolean;
}) {
  const { events, preview } = useBirdPreview();
  const [mainLimit, setMainLimit] = useState(MAIN_PAGE_SIZE);
  const [chronoDir, setChronoDir] = useState<"asc" | "desc">("asc");
  const [photos, setPhotos] = useState<Record<string, PhotoResult>>({});
  const [broken, setBroken] = useState<Record<string, true>>({});

  const orderedItems = useMemo(
    () => (chronoDir === "asc" ? items : [...items].reverse()),
    [items, chronoDir],
  );
  const visibleItems = useMemo(() => orderedItems.slice(0, mainLimit), [orderedItems, mainLimit]);
  const visibleKey = visibleItems.map(photoKeyOf).join("|");

  useEffect(() => {
    loadStorageCache();
    let alive = true;
    const initial: Record<string, PhotoResult> = {};
    const toFetch: BoardSpecies[] = [];
    for (const s of visibleItems) {
      const key = photoKeyOf(s);
      if (photoCache.has(key)) initial[key] = photoCache.get(key) ?? null;
      else toFetch.push(s);
    }
    if (Object.keys(initial).length) setPhotos(prev => ({ ...prev, ...initial }));
    for (const s of toFetch) {
      const key = photoKeyOf(s);
      loadBirdPhoto(s).then(result => {
        if (alive) setPhotos(prev => (prev[key] === result ? prev : { ...prev, [key]: result }));
      });
    }
    return () => {
      alive = false;
    };
  }, [visibleKey]);

  if (!items.length) return null;

  return (
    <div className="bird-board-wrap">
      {preview}
      <div className="bird-board-meta">
        <div className="zoom bird-view-switch" role="group" aria-label="정렬 순서">
          <button type="button" aria-pressed={chronoDir === "asc"} onClick={() => setChronoDir("asc")}>
            처음 본 순
          </button>
          <button type="button" aria-pressed={chronoDir === "desc"} onClick={() => setChronoDir("desc")}>
            최근 본 순
          </button>
        </div>
        <span className="bird-board-stat">
          총 <b>{items.length}종</b>
        </span>
      </div>

      <div className="bird-board bird-board-chrono" data-tier="3">
        {visibleItems.map(s => {
          const key = photoKeyOf(s);
          const tileKey = s.key ?? s.name;
          const photo = photos[key];
          const showImg = !!photo?.src && !broken[key];
          const subEnglish = s.english && s.english !== s.name ? s.english : undefined;
          const tooltip = [s.name, subEnglish, s.scientific, s.badge, s.spotsLabel].filter(Boolean).join(" · ");
          const hue = fallbackHue(s.name);
          const body = (
            <>
              {showImg ? (
                <img
                  src={photo.src}
                  alt={s.name}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() => setBroken(prev => ({ ...prev, [key]: true }))}
                />
              ) : (
                <div
                  className="bird-tile-fallback"
                  style={{ background: `linear-gradient(145deg, hsl(${hue} 42% 92%), hsl(${hue + 14} 38% 82%))` }}
                >
                  <Bird size={32} />
                </div>
              )}
              <div className="bird-tile-overlay">
                <strong>{s.name}</strong>
                {subEnglish && (
                  <span className="bird-tile-sub" lang="en">
                    {subEnglish}
                  </span>
                )}
                {!subEnglish && s.scientific && <em>{s.scientific}</em>}
                {s.badge && <span className="bird-tile-pct">{s.badge}</span>}
              </div>
            </>
          );
          return s.url ? (
            <a
              key={tileKey}
              className="bird-tile tier-3"
              href={s.url}
              target={mobileApp ? undefined : "_blank"}
              rel="noopener noreferrer"
              aria-label={tooltip}
              {...events(s)}
            >
              {body}
            </a>
          ) : (
            <div key={tileKey} className="bird-tile tier-3" aria-label={tooltip} {...events(s)}>
              {body}
            </div>
          );
        })}
      </div>

      {orderedItems.length > visibleItems.length && (
        <div className="bird-board-more">
          <button type="button" onClick={() => setMainLimit(n => n + MAIN_PAGE_SIZE)}>
            나머지 {orderedItems.length - visibleItems.length}종 더 보기
          </button>
        </div>
      )}
      <p className="bird-board-credit">사진 출처: Wikipedia / Wikimedia Commons (각 문서의 CC 라이선스를 따릅니다)</p>
    </div>
  );
}
