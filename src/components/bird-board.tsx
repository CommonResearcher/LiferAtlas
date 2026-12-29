import { useEffect, useRef, useState } from "react";
import { Bird } from "lucide-react";
import { useLang } from "../lib/i18n";

type ThumbSpecies = {
  name: string;
  scientific?: string;
  english?: string;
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

function photoKeyOf(species: ThumbSpecies) {
  return (species.scientific || species.english || species.name).toLowerCase();
}

export function loadBirdPhoto(species: ThumbSpecies): Promise<PhotoResult> {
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
}: ThumbSpecies & {
  expand: (image: { name: string; src: string; original?: string }) => void;
}) {
  const { isKo } = useLang();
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
          aria-label={isKo ? `${name} 사진 확대` : `Enlarge ${name} photo`}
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
